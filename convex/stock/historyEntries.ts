/** The book of changes as people read it: one page at a time, newest first. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantIndexEquality } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import type { HistoryKind } from "./command";
import { productReader } from "./rules";

type History = Doc<"stockHistory">;
type Subject = Doc<"stockHistorySubjects">;

export interface Person {
  readonly id: Id<"users">;
  readonly name: string;
}
/** Names of people, each looked up once. "" for somebody without a name. */
export function personReader(ctx: TenantFunctionContext) {
  const known = new Map<string, Promise<Person>>();
  return (id: Id<"users">) => {
    const person =
      known.get(id) ??
      ctx.members.displayName(id).then((name) => ({ id, name: name ?? "" }));
    known.set(id, person);
    return person;
  };
}

/** May this person read these? Only for queries. */
export const mayRead = async (ctx: TenantFunctionContext, code: string) =>
  ((await ctx.permissionGrants?.([code])) ?? []).includes(code);

const MAX_PAGE = 100;
export const pageSize = (limit: number | undefined) =>
  Math.min(MAX_PAGE, Math.max(1, Math.floor(limit ?? 50)));

type Dated = Pick<Subject, "at" | "_creationTime">;
/** Where a page ended: two changes can have the same time. */
const cursorOf = ({ at, _creationTime }: Dated) => `${at}|${_creationTime}`;
function cursorFrom(text: string): Dated | null {
  const [at, made] = text.split("|").map(Number);
  return Number.isFinite(at) && Number.isFinite(made)
    ? { at: at!, _creationTime: made! }
    : null;
}
const newestFirst = (a: Dated, b: Dated) =>
  b.at - a.at || b._creationTime - a._creationTime;

export interface Period {
  readonly from?: number | undefined;
  /** Up to, but not at, this moment. */
  readonly until?: number | undefined;
}
interface Source {
  readonly table: "stockHistory" | "stockHistorySubjects";
  readonly index: string;
  readonly equality: TenantIndexEquality;
}

/** The newest rows after the end of the page before. */
async function newestRows<T extends History | Subject>(
  ctx: TenantFunctionContext,
  { table, index, equality }: Source,
  limit: number,
  after: Dated | null,
  { from, until }: Period,
): Promise<readonly T[]> {
  const same = after
    ? await ctx.tenantDb
        .byIndex<T>(
          table,
          index,
          [...equality, { field: "at", value: after.at }],
          {
            field: "_creationTime",
            upper: { value: after._creationTime, inclusive: false },
          },
        )
        .take(limit, "desc")
    : [];
  if (same.length === limit) return same;
  const upper = after?.at ?? until;
  const range =
    from === undefined && upper === undefined
      ? undefined
      : {
          field: "at",
          ...(from === undefined
            ? {}
            : { lower: { value: from, inclusive: true } }),
          ...(upper === undefined
            ? {}
            : { upper: { value: upper, inclusive: false } }),
        };
  const older = await ctx.tenantDb
    .byIndex<T>(table, index, equality, range)
    .take(limit - same.length, "desc");
  return [...same, ...older];
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly cursor: string | null;
}
export interface PageArgs {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

/** Reads of one page that may skip rows; then a page can be short. */
const MAX_STEPS = 5;

async function pageOf<T extends History | Subject>(
  ctx: TenantFunctionContext,
  sources: readonly Source[],
  args: PageArgs,
  period: Period = {},
  wanted: (row: T) => boolean = () => true,
): Promise<Page<T>> {
  const limit = pageSize(args.limit);
  let after = args.cursor === undefined ? null : cursorFrom(args.cursor);
  if (args.cursor !== undefined && !after) return { items: [], cursor: null };
  const items: T[] = [];
  for (let step = 0; step < MAX_STEPS; step++) {
    const parts = await Promise.all(
      sources.map((source) => newestRows<T>(ctx, source, limit, after, period)),
    );
    const rows = parts.flat().sort(newestFirst).slice(0, limit);
    const last = rows.at(-1);
    const more = parts.some((part) => part.length === limit);
    for (const row of rows) {
      if (!wanted(row)) continue;
      items.push(row);
      if (items.length === limit)
        return {
          items,
          cursor: more || row !== last ? cursorOf(row) : null,
        };
    }
    if (!more || !last) return { items, cursor: null };
    after = last;
  }
  return { items, cursor: after && cursorOf(after) };
}

export interface EntryFilters extends Period {
  readonly buildingId: Id<"storageBuildings">;
  readonly kinds?: readonly HistoryKind[] | undefined;
  readonly byUserId?: Id<"users"> | undefined;
}

export async function historyPage(
  ctx: TenantFunctionContext,
  filters: EntryFilters,
  page: PageArgs,
): Promise<Page<History>> {
  const { buildingId, byUserId } = filters;
  const kinds = [...new Set(filters.kinds ?? [])];
  const table = "stockHistory";
  const building = { field: "buildingId", value: buildingId };
  if (byUserId)
    return pageOf<History>(
      ctx,
      [
        {
          table,
          index: "by_orgId_buildingId_byUserId_at",
          equality: [building, { field: "byUserId", value: byUserId }],
        },
      ],
      page,
      filters,
      (row) => !kinds.length || kinds.includes(row.kind),
    );
  const sources: Source[] = kinds.length
    ? kinds.map((kind) => ({
        table,
        index: "by_orgId_buildingId_kind_at",
        equality: [building, { field: "kind", value: kind }],
      }))
    : [{ table, index: "by_orgId_buildingId_at", equality: [building] }];
  return pageOf<History>(ctx, sources, page, filters);
}

/** The changes that touched one pallet, place, lot, product or document. */
export async function pageAbout(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  subject: string,
  page: PageArgs,
): Promise<Page<History>> {
  const { items, cursor } = await pageOf<Subject>(
    ctx,
    [
      {
        table: "stockHistorySubjects",
        index: "by_orgId_subject_at",
        equality: [{ field: "subject", value: subject }],
      },
    ],
    page,
    {},
    (row) => row.warehouseId === warehouseId,
  );
  const rows = await Promise.all(
    items.map(({ historyId }) =>
      ctx.tenantDb.get<History>("stockHistory", historyId),
    ),
  );
  return { items: rows.flatMap((row) => (row ? [row] : [])), cursor };
}

/** Entries with the names of people and products filled in. */
export async function entryViews(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  entries: readonly History[],
) {
  const costs = await mayRead(ctx, CODE.stock.seeCosts);
  const person = personReader(ctx);
  const products = productReader(ctx, warehouseId);
  return Promise.all(
    entries.map(async (entry) => ({
      id: entry._id,
      buildingId: entry.buildingId,
      at: entry.at,
      by: await person(entry.byUserId),
      kind: entry.kind,
      text: entry.text,
      ...(entry.reason === undefined ? {} : { reason: entry.reason }),
      ...(entry.party === undefined ? {} : { party: entry.party }),
      lines: await Promise.all(
        entry.lines.map(async ({ value, ...line }) => {
          const product = await products(line.productId);
          return {
            ...line,
            name: product?.name ?? "",
            sku: product?.sku ?? "",
            unit: product?.unit ?? "",
            ...(costs && value !== undefined ? { value } : {}),
          };
        }),
      ),
      ...(entry.undoneAt !== undefined && entry.undoneByUserId
        ? {
            undone: {
              by: await person(entry.undoneByUserId),
              at: entry.undoneAt,
            },
          }
        : {}),
    })),
  );
}
export type EntryView = Awaited<ReturnType<typeof entryViews>>[number];
