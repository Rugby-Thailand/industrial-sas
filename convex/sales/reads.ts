/**
 * Everything the quotation screens read. Each answer is built from what this
 * person's steps may see (`model/sales/quotations.ts`): a part they may not
 * have is not in the answer at all, and is not read from its table.
 */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { companyLogo } from "../hr";
import { memoizeLookup } from "../lib/tenantContextLookups";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { SALES_PERMISSION_CODES } from "../model/authorization/navigationPermissions";
import {
  eventSeen,
  STEP_PERMISSION,
  STEPS,
  type Rights,
} from "../model/sales/quotations";
import { readCosts, readLines } from "./content";
import { detail, isOwnAsk, readDetail } from "./detail";
import { stepHolderFields, stepHolders } from "./people";
import {
  customer,
  customersNamed,
  customersOf,
  distinct,
  namesOf,
  newestPage,
  numberStarts,
  present,
  typedText,
} from "./lists";
import {
  customerName,
  loadQuotation,
  loadVersion,
  rightsOf,
  seenBy,
  turnOf,
  type Quotation,
} from "./shared";
import { defined } from "./common";
import {
  eventKind,
  quantityFields,
  quotationStatus,
  requestFields,
  sentWay,
  step,
  waitsFor,
} from "./validators";

const anySales = {
  anyPermissionCodes: SALES_PERMISSION_CODES,
  target: { table: "salesQuotations" },
} as const;

/** Rows of one list of what waits; past this the screen says there are more. */
const MAX_WAITING = 50;
/** Counted for a badge, which then reads "99+". */
const MAX_COUNTED = 100;
const MAX_FOUND = 20;
/** Looked at for them: some may not be this person's to open. */
const MAX_LOOKED_AT = 100;

const row = v.object({
  quotationId: v.id("salesQuotations"),
  number: v.string(),
  status: quotationStatus,
  waitsFor,
  waitsSince: v.number(),
  updatedAt: v.number(),
  versionNo: v.number(),
  customer,
  request: v.object(requestFields),
  /** Only for who may see the price of this version. */
  offer: v.optional(
    v.object({
      totalSatang: v.number(),
      validUntil: v.optional(v.string()),
    }),
  ),
});

function rowReader(ctx: TenantFunctionContext, rights: Rights) {
  const customerOf = customersOf(ctx);
  /** `null` when the quotation is not this person's to open. */
  return async (quotation: Quotation) => {
    const version = await loadVersion(ctx, quotation);
    const sees = seenBy(rights, quotation, version);
    if (sees === null) return null;
    return defined({
      quotationId: quotation._id,
      number: quotation.number,
      ...turnOf(quotation, rights),
      updatedAt: quotation.updatedAt,
      versionNo: quotation.versionNo,
      customer: await customerOf(quotation.customerId),
      request: quotation.request,
      offer: sees.price
        ? defined({
            totalSatang: version.money.totalSatang,
            validUntil: version.terms.validUntil,
          })
        : undefined,
    });
  };
}

const waitingFor = (ctx: TenantFunctionContext, who: Quotation["waitsFor"]) =>
  ctx.tenantDb.byIndex<Quotation>(
    "salesQuotations",
    "by_orgId_waitsFor_waitsSince",
    [{ field: "waitsFor", value: who }],
  );

/** What waits for this person, the longest wait first, for each step. */
export const waiting = queryWithOrg({
  ...anySales,
  args: {},
  returns: v.array(
    v.object({ step, quotations: v.array(row), more: v.boolean() }),
  ),
  handler: async (ctx) => {
    const rights = await rightsOf(ctx);
    const read = rowReader(ctx, rights);
    return await Promise.all(
      [...rights].map(async (mine) => {
        const { rows, truncated } = await waitingFor(ctx, mine).upTo(
          MAX_WAITING,
        );
        return {
          step: mine,
          quotations: (
            await Promise.all(
              rows.filter((one) => !isOwnAsk(ctx, one)).map(read),
            )
          ).filter(present),
          more: truncated,
        };
      }),
    );
  },
});

/** How many wait for this person, for Home. */
export const waitingCount = queryWithOrg({
  ...anySales,
  args: {},
  returns: v.object({ count: v.number(), more: v.boolean() }),
  handler: async (ctx) => {
    const found = await Promise.all(
      [...(await rightsOf(ctx))].map((mine) =>
        waitingFor(ctx, mine).upTo(MAX_COUNTED),
      ),
    );
    return {
      count: found
        .flatMap(({ rows }) => rows)
        .filter((one) => !isOwnAsk(ctx, one)).length,
      more: found.some(({ truncated }) => truncated),
    };
  },
});

/**
 * The rest, the newest change first: `OPEN` waits for somebody else or for
 * the customer, `DONE` was lost or dropped. A page may hold fewer rows than
 * asked for, because what waits for this person is in `waiting`. Past the
 * first rows it is not: then the page asks for all of them, `withMine`.
 */
export const list = queryWithOrg({
  ...anySales,
  args: {
    group: v.union(v.literal("OPEN"), v.literal("DONE")),
    pageSize: v.number(),
    cursor: v.optional(v.string()),
    withMine: v.optional(v.boolean()),
  },
  returns: v.object({
    quotations: v.array(row),
    /** Missing on the last page. */
    cursor: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const rights = await rightsOf(ctx);
    const found = await newestPage(
      ctx.tenantDb.byIndex<Quotation>(
        "salesQuotations",
        "by_orgId_open_updatedAt",
        [{ field: "open", value: args.group === "OPEN" }],
      ),
      args,
    );
    const mine: ReadonlySet<string> = rights;
    const rows = await Promise.all(
      found.rows
        .filter(
          (one) =>
            args.withMine || !mine.has(one.waitsFor) || isOwnAsk(ctx, one),
        )
        .map(rowReader(ctx, rights)),
    );
    return {
      quotations: rows.filter(present),
      ...found.next,
    };
  },
});

/** By the start of its number, or of the customer's name. */
export const find = queryWithOrg({
  ...anySales,
  args: { text: v.string() },
  returns: v.array(row),
  handler: async (ctx, { text }) => {
    const typed = typedText(text);
    if (typed === null) return [];
    const [byNumber, customers] = await Promise.all([
      ctx.tenantDb
        .byIndex<Quotation>(
          "salesQuotations",
          "by_orgId_number",
          [],
          numberStarts("QT", typed),
        )
        .take(MAX_LOOKED_AT),
      customersNamed(ctx, typed),
    ]);
    const byCustomer = await Promise.all(
      customers.map(({ _id }) =>
        ofCustomer(ctx, _id).take(MAX_LOOKED_AT, "desc"),
      ),
    );
    const found = distinct([...byNumber, ...byCustomer.flat()]);
    const read = rowReader(ctx, await rightsOf(ctx));
    const rows = [];
    // Mostly the first ones are enough.
    for (
      let from = 0;
      rows.length < MAX_FOUND && from < found.length;
      from += MAX_FOUND
    )
      rows.push(
        ...(
          await Promise.all(found.slice(from, from + MAX_FOUND).map(read))
        ).filter(present),
      );
    return rows.slice(0, MAX_FOUND);
  },
});

const ofCustomer = (ctx: TenantFunctionContext, id: string) =>
  ctx.tenantDb.byIndex<Quotation>(
    "salesQuotations",
    "by_orgId_customerId_updatedAt",
    [{ field: "customerId", value: id }],
  );

/**
 * Earlier quotations of this customer whose cost can be used again. It says
 * which lines, and never what they cost.
 */
export const earlier = queryWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: { table: "salesQuotations" },
  args: { quotationId: v.string() },
  returns: v.array(
    v.object({
      quotationId: v.id("salesQuotations"),
      number: v.string(),
      what: v.string(),
      updatedAt: v.number(),
      lines: v.array(
        v.object({
          text: v.string(),
          unit: v.string(),
          quantities: v.array(v.object(quantityFields)),
        }),
      ),
    }),
  ),
  handler: async (ctx, { quotationId }) => {
    const quotation = await loadQuotation(ctx, quotationId);
    if (quotation === null) return [];
    const rows = await Promise.all(
      (await ofCustomer(ctx, quotation.customerId).take(MAX_FOUND, "desc"))
        .filter(
          ({ _id, versionId }) =>
            _id !== quotation._id && versionId !== undefined,
        )
        .map(async (one) => {
          const [lines, costs] = await Promise.all([
            readLines(ctx, one.versionId!),
            readCosts(ctx, one.versionId!),
          ]);
          return {
            quotationId: one._id,
            number: one.number,
            what: one.request.what,
            updatedAt: one.updatedAt,
            lines: lines
              .filter(({ _id }) => costs.has(_id))
              .map(({ text, unit, quantities }) => ({
                text,
                unit,
                quantities: quantities.map(({ units, scale }) => ({
                  units,
                  scale,
                })),
              })),
          };
        }),
    );
    return rows.filter(({ lines }) => lines.length > 0);
  },
});

/** One quotation, by default its newest version; `null` when not theirs. */
export const get = queryWithOrg({
  ...anySales,
  args: { quotationId: v.string(), versionNo: v.optional(v.number()) },
  returns: v.union(v.null(), detail),
  handler: async (ctx, { quotationId, versionNo }) => {
    const quotation = await loadQuotation(ctx, quotationId);
    return quotation && (await readDetail(ctx, quotation, versionNo));
  },
});

/** What happened, the newest first. */
export const history = queryWithOrg({
  ...anySales,
  args: { quotationId: v.string(), cursor: v.optional(v.string()) },
  returns: v.object({
    events: v.array(
      v.object({
        kind: eventKind,
        versionNo: v.number(),
        /** The customer's name when they did it themselves, by the link. */
        by: v.string(),
        byLink: v.optional(v.literal(true)),
        at: v.number(),
        way: v.optional(sentWay),
        /** Only for who may read them: they may name a cost or a price. */
        text: v.optional(v.string()),
      }),
    ),
    cursor: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const quotation = await loadQuotation(ctx, args.quotationId);
    if (quotation === null) return { events: [] };
    const rights = await rightsOf(ctx);
    const sees = seenBy(rights, quotation, await loadVersion(ctx, quotation));
    if (sees === null) return { events: [] };
    const found = await newestPage(
      ctx.tenantDb.byIndex<Doc<"salesQuotationEvents">>(
        "salesQuotationEvents",
        "by_orgId_quotationId_at",
        [{ field: "quotationId", value: quotation._id }],
      ),
      args,
    );
    const nameOf = namesOf(ctx);
    const customerOf = memoizeLookup(() => customerName(ctx, quotation));
    const events = await Promise.all(
      found.rows.map(async (event) => {
        const seen = eventSeen(event.kind, rights, sees);
        if (!seen.line) return null;
        return defined({
          kind: event.kind,
          versionNo: event.versionNo,
          by: event.byUserId
            ? await nameOf(event.byUserId)
            : await customerOf("customer"),
          byLink: event.byLink,
          at: event.at,
          way: event.way,
          text: seen.words ? event.text : undefined,
        });
      }),
    );
    return {
      events: events.filter(present),
      ...found.next,
    };
  },
});

/**
 * Who has each role now, to say who a step waits for. `at` is the reader's
 * time, rounded: a role counts while its member's time in the organization
 * runs, and a query has no clock of its own.
 */
export const people = queryWithOrg({
  ...anySales,
  args: { at: v.number() },
  returns: v.array(v.object({ step, ...stepHolderFields })),
  handler: async (ctx, { at }) =>
    await stepHolders(
      ctx,
      STEPS.map((one) => [one, STEP_PERMISSION[one]] as const),
      at,
    ),
});

/** The company's logo for the paper. Apart, because of its size. */
export const logo = queryWithOrg({
  ...anySales,
  args: {},
  returns: v.union(
    v.null(),
    v.object({ mimeType: v.string(), base64: v.string() }),
  ),
  handler: async (ctx) => {
    const found = await companyLogo(ctx);
    return found && { mimeType: found.mimeType, base64: found.base64 };
  },
});
