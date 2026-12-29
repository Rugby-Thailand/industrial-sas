/**
 * A whole year of holidays for several workplaces at once.
 *
 * A workplace's own holidays (`hrHolidays`) are the one list: attendance
 * reads them, employees see them, and single dates are added to them in
 * `setup.ts`. `save` makes a year of them equal to a list, `plan` says
 * beforehand what that changes. Both use `planSite`, so what was shown is what
 * happens. Dates in a closed month stay as they are, and so does what the
 * person may not change: adding, changing and removing are separate rights.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { CODE } from "../model/authorization/featureRegistry";
import {
  MAX_APPLY_SITES,
  validDays,
  validYear,
  type Day,
} from "./holidayCalendars";
import { holidayFacts } from "./schema/holidayCalendars";
import {
  fail,
  hrCommand,
  isRefusal,
  periodLockReader,
  siteOf,
  siteScope,
  type Refusal,
} from "./shared";
import { yearHolidays } from "./yearHolidays";

type Holiday = Doc<"hrHolidays">;
type Site = Doc<"warehouses">;
type Cell = "create" | "update" | "delete";
type Cells = Readonly<Record<Cell, boolean>>;

const daySchema = v.object({
  date: v.string(),
  name: v.string(),
  ...holidayFacts,
});
const lists = v.array(
  v.object({
    warehouseIds: v.array(v.id("warehouses")),
    days: v.array(daySchema),
  }),
);
const named = {
  date: v.string(),
  name: v.string(),
  nameEn: v.optional(v.string()),
};
const planReturns = v.union(
  v.object({
    ok: v.literal(false),
    code: v.string(),
    reason: v.optional(v.string()),
  }),
  v.object({
    ok: v.literal(true),
    sites: v.array(
      v.object({
        warehouseId: v.id("warehouses"),
        name: v.string(),
        added: v.array(v.object(named)),
        moved: v.array(v.object({ ...named, from: v.string() })),
        renamed: v.array(v.object({ ...named, from: v.string() })),
        removed: v.array(v.object(named)),
        /** What stays as it is although the list says otherwise. */
        kept: v.array(
          v.object({
            ...named,
            why: v.union(v.literal("CLOSED"), v.literal("NOT_ALLOWED")),
          }),
        ),
        /** The list as it is now, to go back to. */
        before: v.array(daySchema),
      }),
    ),
  }),
);

interface Change {
  readonly before: Holiday | null;
  readonly day: Day | null;
}
interface SitePlan {
  readonly site: Site;
  readonly before: readonly Holiday[];
  readonly added: readonly Day[];
  readonly moved: readonly { readonly before: Holiday; readonly day: Day }[];
  readonly renamed: readonly { readonly before: Holiday; readonly day: Day }[];
  readonly removed: readonly Holiday[];
  readonly kept: readonly {
    readonly date: string;
    readonly name: string;
    readonly nameEn?: string;
    readonly why: "CLOSED" | "NOT_ALLOWED";
  }[];
}

const byDate = <Row extends { readonly date: string }>(rows: Row[]) =>
  rows.sort((a, b) => (a.date < b.date ? -1 : 1));

async function planSite(
  ctx: TenantFunctionContext,
  site: Site,
  year: number,
  days: readonly Day[],
  cells: Cells,
): Promise<SitePlan> {
  const before = await yearHolidays(ctx, site._id, year);
  const wanted = new Map(days.map((day) => [day.date, day]));
  const there = new Set(before.map((row) => row.date));
  const gone = before.filter((row) => !wanted.has(row.date));
  const fresh = days.filter((day) => !there.has(day.date));
  const renamed = before.flatMap((row) => {
    const day = wanted.get(row.date);
    return day !== undefined &&
      (day.name !== row.name || day.nameEn !== row.nameEn)
      ? [{ before: row, day }]
      : [];
  });
  // The same holiday on another date moved: it is neither new nor gone.
  const moved = gone.flatMap((row) => {
    const at = fresh.findIndex((day) => day.name === row.name);
    return at < 0 ? [] : [{ before: row, day: fresh.splice(at, 1)[0]! }];
  });
  const movedAway = new Set(moved.map((move) => move.before._id));
  const removed = gone.filter((row) => !movedAway.has(row._id));

  const lockOn = periodLockReader(ctx, site._id, [
    ...fresh.map((day) => day.date),
    ...removed.map((row) => row.date),
    ...renamed.map(({ day }) => day.date),
    ...moved.flatMap((move) => [move.before.date, move.day.date]),
  ]);
  const kept: SitePlan["kept"][number][] = [];
  const allowed = async <Item extends Change>(
    items: readonly Item[],
    cell: Cell,
  ) => {
    const open: Item[] = [];
    for (const item of items) {
      const dates = [item.before?.date, item.day?.date].filter(
        (date) => date !== undefined,
      );
      let closed = false;
      for (const date of dates) closed ||= (await lockOn(date)) !== null;
      if (!closed && cells[cell]) open.push(item);
      else
        kept.push({
          ...plain((item.before ?? item.day)!),
          why: closed ? "CLOSED" : "NOT_ALLOWED",
        });
    }
    return open;
  };
  const adds = await allowed(
    fresh.map((day) => ({ before: null, day })),
    "create",
  );
  const moves = await allowed(moved, "update");
  const renames = await allowed(renamed, "update");
  const removes = await allowed(
    removed.map((row) => ({ before: row, day: null })),
    "delete",
  );
  return {
    site,
    before,
    added: adds.map(({ day }) => day),
    moved: moves,
    renamed: renames,
    removed: removes.map((item) => item.before),
    kept: byDate(kept),
  };
}

/** Every workplace of the lists with what changes there, or why not. */
async function planLists(
  ctx: TenantFunctionContext,
  args: {
    readonly year: number;
    readonly lists: readonly {
      readonly warehouseIds: readonly string[];
      readonly days: readonly Omit<Day, "status">[];
    }[];
  },
): Promise<Refusal | readonly SitePlan[]> {
  if (!validYear(args.year)) return fail("YEAR_INVALID", "year");
  const ids = args.lists.flatMap((list) => list.warehouseIds);
  if (
    ids.length < 1 ||
    ids.length > MAX_APPLY_SITES ||
    new Set(ids).size !== ids.length
  )
    return fail("SITES_INVALID", "lists");
  const held = new Set(
    await grantedPermissionsAmong(ctx, [
      CODE.companyHolidays.create,
      CODE.companyHolidays.update,
      CODE.companyHolidays.delete,
    ]),
  );
  const cells: Cells = {
    create: held.has(CODE.companyHolidays.create),
    update: held.has(CODE.companyHolidays.update),
    delete: held.has(CODE.companyHolidays.delete),
  };
  const scope = await siteScope(ctx);
  const plans: SitePlan[] = [];
  for (const list of args.lists) {
    const days = validDays(
      args.year,
      list.days.map((day) => ({ ...day, status: "ACTIVE" as const })),
    );
    if (!Array.isArray(days)) return days;
    for (const id of list.warehouseIds) {
      const site = await siteOf(ctx, scope, id);
      if (site === null) return fail("SITE_UNAVAILABLE", "lists", id);
      plans.push(await planSite(ctx, site, args.year, days, cells));
    }
  }
  return plans;
}

const factsOf = (row: Holiday | Day) => ({
  ...(row.nameEn === undefined ? {} : { nameEn: row.nameEn }),
  ...(row.type === undefined ? {} : { type: row.type }),
  ...(row.workBasisPoints === undefined
    ? {}
    : { workBasisPoints: row.workBasisPoints }),
  ...(row.overtimeBasisPoints === undefined
    ? {}
    : { overtimeBasisPoints: row.overtimeBasisPoints }),
});

const plain = ({
  date,
  name,
  nameEn,
}: Pick<Day, "date" | "name" | "nameEn">) => ({
  date,
  name,
  ...(nameEn === undefined ? {} : { nameEn }),
});

/** What `save` would do with this list, workplace by workplace. */
export const plan = queryWithOrg({
  args: { year: v.number(), lists },
  returns: planReturns,
  permissionCode: CODE.companyHolidays.read,
  target: { table: "hrHolidays" },
  handler: async (ctx, args) => {
    const plans = await planLists(ctx, args);
    if (isRefusal(plans))
      return {
        ok: false as const,
        code: plans.error.code,
        ...(plans.error.reason === undefined
          ? {}
          : { reason: plans.error.reason }),
      };
    return {
      ok: true as const,
      sites: plans.map((one) => ({
        warehouseId: one.site._id,
        name: one.site.name,
        added: one.added.map(plain),
        moved: one.moved.map(({ before, day }) => ({
          ...plain(day),
          from: before.date,
        })),
        renamed: one.renamed.map(({ before, day }) => ({
          ...plain(day),
          from: before.name,
        })),
        removed: one.removed.map(plain),
        kept: [...one.kept],
        before: one.before.map((row) => ({ ...plain(row), ...factsOf(row) })),
      })),
    };
  },
});

const KINDS = ["added", "moved", "renamed", "removed"] as const;

/** Make a year of these workplaces equal to their list. */
export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    year: v.number(),
    lists,
    /** How many changes the person was shown; anything else is refused. */
    expected: v.object({
      added: v.number(),
      moved: v.number(),
      renamed: v.number(),
      removed: v.number(),
    }),
  },
  returns: v.any(),
  permissionCode: CODE.companyHolidays.create,
  target: { table: "hrHolidays" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.holidayYear.save",
      requestId: args.requestId,
      payload: { year: args.year, lists: args.lists, expected: args.expected },
      table: "warehouses",
      run: async () => {
        const plans = await planLists(ctx, args);
        if (isRefusal(plans)) return plans;
        // Somebody else changed a list between the preview and the tap.
        if (
          KINDS.some(
            (kind) =>
              plans.reduce((sum, one) => sum + one[kind].length, 0) !==
              args.expected[kind],
          )
        )
          return fail("HOLIDAYS_CHANGED");
        const now = Date.now();
        for (const one of plans) {
          for (const row of one.removed)
            await ctx.tenantDb.delete("hrHolidays", row._id);
          for (const { before, day } of [...one.moved, ...one.renamed])
            await ctx.tenantDb.patch("hrHolidays", before._id, {
              date: day.date,
              name: day.name,
              nameEn: day.nameEn,
            });
          for (const day of one.added)
            await ctx.tenantDb.insert("hrHolidays", {
              warehouseId: one.site._id,
              date: day.date,
              name: day.name,
              ...factsOf(day),
              createdAt: now,
              createdByUserId: ctx.tenant.actor._id,
            });
        }
        return {
          documentId: plans[0]!.site._id,
          changes: [
            { field: "year", to: String(args.year) },
            ...plans.flatMap((one) => [
              { field: "site", to: one.site._id },
              ...one.added.map((day) => ({
                field: "added",
                to: `${day.date} ${day.name}`,
              })),
              ...one.moved.map(({ before, day }) => ({
                field: "moved",
                from: before.date,
                to: `${day.date} ${day.name}`,
              })),
              ...one.renamed.map(({ before, day }) => ({
                field: "renamed",
                from: before.name,
                to: `${day.date} ${day.name}`,
              })),
              ...one.removed.map((row) => ({
                field: "removed",
                from: `${row.date} ${row.name}`,
              })),
            ]),
          ],
        };
      },
    }),
});
