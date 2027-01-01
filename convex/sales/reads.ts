/**
 * Everything the quotation screens read. Each answer is built from what this
 * person's steps may see (`model/sales/quotations.ts`): a part they may not
 * have is not in the answer at all, and is not read from its table.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { companyLogo } from "../hr";
import { memoizeLookup } from "../lib/tenantContextLookups";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { SALES_PERMISSION_CODES } from "../model/authorization/navigationPermissions";
import { normalizeCustomerName } from "../model/customers/customers";
import {
  eventSeen,
  mayDo,
  QUOTATION_ACTIONS,
  STEP_PERMISSION,
  STEPS,
  type Rights,
} from "../model/sales/quotations";
import { readCostNote, readCosts, readLines, readProfit } from "./content";
import { readDocuments } from "./fileRows";
import { newestAsk } from "./lowPrice";
import { buildPaper } from "./paper";
import { stepHolders } from "./people";
import {
  customerName,
  loadQuotation,
  loadVersion,
  rightsOf,
  seenBy,
  turnOf,
  type Quotation,
  type Version,
} from "./shared";
import { defined } from "./common";
import {
  answerFields,
  costFields,
  eventKind,
  lineDiscount,
  lineFields,
  moneyFields,
  paperFields,
  profitFields,
  quantityFields,
  quotationAction,
  quotationStatus,
  requestFields,
  sentWay,
  step,
  termsFields,
  waitsFor,
  wholeDiscount,
} from "./validators";

const anySales = {
  anyPermissionCodes: SALES_PERMISSION_CODES,
  target: { table: "salesQuotations" },
} as const;

/** Rows of one list of what waits; past this the screen says there are more. */
const MAX_WAITING = 50;
const MAX_PAGE = 50;
/** Counted for a badge, which then reads "99+". */
const MAX_COUNTED = 100;
const MAX_FOUND = 20;
/** Looked at for them: some may not be this person's to open. */
const MAX_LOOKED_AT = 100;
const MAX_FOUND_CUSTOMERS = 5;
const MAX_VERSIONS = 50;

const customer = v.object({
  customerId: v.id("customers"),
  name: v.string(),
});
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
  const customerOf = memoizeLookup((id: Id<"customers">) =>
    ctx.tenantDb.get<Doc<"customers">>("customers", id),
  );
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
      customer: {
        customerId: quotation.customerId,
        name: (await customerOf(quotation.customerId))?.name ?? "—",
      },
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
const present = <T>(value: T | null): value is T => value !== null;

const waitingFor = (ctx: TenantFunctionContext, who: Quotation["waitsFor"]) =>
  ctx.tenantDb.byIndex<Quotation>(
    "salesQuotations",
    "by_orgId_waitsFor_waitsSince",
    [{ field: "waitsFor", value: who }],
  );

/** A Price approver has no yes for what they asked themselves. */
const isOwnAsk = (ctx: TenantFunctionContext, quotation: Quotation) =>
  quotation.status === "TO_APPROVE" &&
  quotation.priceUserId === ctx.tenant.actor._id;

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
    const found = await ctx.tenantDb
      .byIndex<Quotation>("salesQuotations", "by_orgId_open_updatedAt", [
        { field: "open", value: args.group === "OPEN" },
      ])
      .page({
        limit: Math.min(Math.max(1, Math.trunc(args.pageSize)), MAX_PAGE),
        ...(args.cursor === undefined ? {} : { cursor: args.cursor }),
        order: "desc",
      });
    const mine: ReadonlySet<string> = rights;
    const rows = await Promise.all(
      found.page
        .filter(
          (one) =>
            args.withMine || !mine.has(one.waitsFor) || isOwnAsk(ctx, one),
        )
        .map(rowReader(ctx, rights)),
    );
    return {
      quotations: rows.filter(present),
      ...(found.isDone ? {} : { cursor: found.continueCursor }),
    };
  },
});

/** By the start of its number, or of the customer's name. */
export const find = queryWithOrg({
  ...anySales,
  args: { text: v.string() },
  returns: v.array(row),
  handler: async (ctx, { text }) => {
    const typed = text.normalize("NFKC").trim();
    if (typed === "" || typed.length > 100) return [];
    const { tenantDb } = ctx;
    const startsWith = (field: string, value: string) => ({
      field,
      lower: { value, inclusive: true },
      upper: { value: `${value}\uffff`, inclusive: false },
    });
    // "412" finds QT-0412 too.
    const digits = /^\d+$/.test(typed) ? `QT-${typed.padStart(4, "0")}` : null;
    const [byNumber, customers] = await Promise.all([
      tenantDb
        .byIndex<Quotation>(
          "salesQuotations",
          "by_orgId_number",
          [],
          startsWith("number", digits ?? typed.toUpperCase()),
        )
        .take(MAX_LOOKED_AT),
      tenantDb
        .byIndex<Doc<"customers">>(
          "customers",
          "by_orgId_normalizedName",
          [],
          startsWith("normalizedName", normalizeCustomerName(typed)),
        )
        .take(MAX_FOUND_CUSTOMERS),
    ]);
    const byCustomer = await Promise.all(
      customers.map(({ _id }) =>
        ofCustomer(ctx, _id).take(MAX_LOOKED_AT, "desc"),
      ),
    );
    const found = [
      ...new Map(
        [...byNumber, ...byCustomer.flat()].map((one) => [one._id, one]),
      ).values(),
    ];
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

const detail = v.object({
  quotationId: v.id("salesQuotations"),
  number: v.string(),
  status: quotationStatus,
  waitsFor,
  waitsSince: v.number(),
  /** Send it back as `expectedRevision`. */
  revision: v.number(),
  customer,
  request: v.object(requestFields),
  /** What is asked, until it is answered. */
  question: v.optional(
    v.object({ from: step, text: v.string(), by: v.string(), at: v.number() }),
  ),
  /** The customer's order that was made from it. Not for the Cost maker. */
  orderId: v.optional(v.id("salesOrders")),
  /** The quotation whose cost was used again. */
  costFrom: v.optional(v.string()),
  /** Who does each step here, once somebody did. */
  people: v.object({
    contact: v.string(),
    cost: v.optional(v.string()),
    price: v.optional(v.string()),
  }),
  /** What this person may do now. */
  actions: v.array(quotationAction),
  /** The newest first. */
  versions: v.array(
    v.object({ versionNo: v.number(), sentAt: v.optional(v.number()) }),
  ),
  /** The version the rest of the answer is about. */
  versionNo: v.number(),
  lines: v.array(
    v.object({
      lineId: v.id("salesQuotationLines"),
      ...lineFields,
      quantities: v.array(v.object(quantityFields)),
      addedBy: v.union(v.literal("COST"), v.literal("PRICE")),
    }),
  ),
  files: v.array(
    v.object({
      documentId: v.id("customerDocuments"),
      title: v.string(),
      kind: v.string(),
      mimeType: v.string(),
      size: v.number(),
      addedBy: step,
      by: v.string(),
      at: v.number(),
      toCustomer: v.boolean(),
      sent: v.boolean(),
    }),
  ),
  /** Not for the Cost maker; for Customer contact once it is finished. */
  offer: v.optional(
    v.object({
      /** In the order of `lines`. */
      lines: v.array(
        v.object({
          lineId: v.id("salesQuotationLines"),
          chosen: v.number(),
          eachSatang: v.array(v.union(v.number(), v.null())),
          discount: v.optional(lineDiscount),
        }),
      ),
      discount: v.optional(wholeDiscount),
      terms: v.object(termsFields),
      note: v.optional(v.string()),
      money: v.object(moneyFields),
      readyAt: v.optional(v.number()),
      sentAt: v.optional(v.number()),
      sentWays: v.array(sentWay),
      paper: v.object(paperFields),
    }),
  ),
  /** The customer's last answer; not for the Cost maker. */
  answer: v.optional(
    v.object({
      ...answerFields,
      versionNo: v.number(),
      /** Who wrote it down, or the customer when it came by their link. */
      by: v.string(),
      byLink: v.optional(v.literal(true)),
      at: v.number(),
    }),
  ),
  /** For the Cost maker, the Price setter and the Price approver. */
  costs: v.optional(
    v.array(v.object({ lineId: v.id("salesQuotationLines"), ...costFields })),
  ),
  /** The same three: what the Cost maker wrote with it. */
  costNote: v.optional(
    v.object({
      text: v.string(),
      by: v.string(),
      /** Whether the reader wrote it. */
      mine: v.boolean(),
    }),
  ),
  /**
   * For the Price setter and the Price approver: the last time a yes was asked
   * for this version.
   */
  lowPrice: v.optional(
    v.object({
      reason: v.string(),
      by: v.string(),
      at: v.number(),
      /** Missing while it waits, or when it was taken back before one. */
      answer: v.optional(
        v.object({
          yes: v.boolean(),
          words: v.optional(v.string()),
          by: v.string(),
          at: v.number(),
        }),
      ),
    }),
  ),
  /** For the Price setter and the Price approver. */
  profit: v.optional(
    v.object({
      ...profitFields,
      /** Who let it pass under the limit. */
      allowed: v.optional(v.object({ by: v.string(), at: v.number() })),
      /** The Price setter took a line of the Cost maker away (`replacesCost`). */
      costLineTaken: v.optional(v.literal(true)),
    }),
  ),
});

/** One quotation, by default its newest version; `null` when not theirs. */
export const get = queryWithOrg({
  ...anySales,
  args: { quotationId: v.string(), versionNo: v.optional(v.number()) },
  returns: v.union(v.null(), detail),
  handler: async (ctx, args) => {
    const quotation = await loadQuotation(ctx, args.quotationId);
    if (quotation === null) return null;
    const { tenantDb } = ctx;
    const [rights, versions] = await Promise.all([
      rightsOf(ctx),
      tenantDb
        .byIndex<Version>("salesQuotationVersions", "by_orgId_quotationId_no", [
          { field: "quotationId", value: quotation._id },
        ])
        .take(MAX_VERSIONS, "desc"),
    ]);
    const newest = versions.find(({ _id }) => _id === quotation.versionId);
    const version =
      args.versionNo === undefined
        ? newest
        : versions.find(({ no }) => no === args.versionNo);
    if (newest === undefined || version === undefined) return null;
    const sees = seenBy(rights, quotation, version);
    if (sees === null) return null;

    const nameOf = memoizeLookup(
      async (userId: string) => (await ctx.members.displayName(userId)) ?? "—",
    );
    const [
      lines,
      costs,
      costNote,
      profit,
      ask,
      files,
      who,
      contact,
      cost,
      price,
    ] = await Promise.all([
      readLines(ctx, version._id),
      sees.cost ? readCosts(ctx, version._id) : null,
      sees.cost ? readCostNote(ctx, version._id) : null,
      sees.profit ? readProfit(ctx, version._id) : null,
      sees.profit ? newestAsk(ctx, version._id) : undefined,
      readDocuments(ctx, quotation._id),
      tenantDb.get<Doc<"customers">>("customers", quotation.customerId),
      nameOf(quotation.contactUserId),
      quotation.costUserId && nameOf(quotation.costUserId),
      quotation.priceUserId && nameOf(quotation.priceUserId),
    ]);
    const { question, answer } = quotation;
    // A question to the Cost maker may name a cost or a price.
    const asked =
      question &&
      eventSeen(
        question.from === "COST" ? "CONTACT_ASKED" : "COST_MAKER_ASKED",
        rights,
        sees,
      ).words
        ? {
            from: question.from,
            text: question.text,
            by: await nameOf(question.byUserId),
            at: question.at,
          }
        : undefined;
    // An answer may name a price. It is about what was sent, so Customer
    // contact keeps it while the next version is worked on.
    const answered =
      answer && eventSeen("ANSWERED_CHANGE", rights, sees).words
        ? (({ byUserId, ...said }) => ({
            ...said,
            by: byUserId ? nameOf(byUserId) : (who?.name ?? "—"),
          }))(answer)
        : undefined;

    return defined({
      quotationId: quotation._id,
      number: quotation.number,
      ...turnOf(quotation, rights),
      revision: quotation.revision,
      customer: {
        customerId: quotation.customerId,
        name: who?.name ?? "—",
      },
      request: quotation.request,
      question: asked,
      orderId: sees.price ? quotation.orderId : undefined,
      costFrom: quotation.costFrom,
      people: defined({
        contact,
        cost: cost || undefined,
        price: price || undefined,
      }),
      // An older version is only to look at.
      actions:
        version._id === newest._id
          ? QUOTATION_ACTIONS.filter(
              (action) =>
                mayDo(action, quotation.status, rights) &&
                !(action === "answerLowPrice" && isOwnAsk(ctx, quotation)),
            )
          : [],
      versions: versions.map(({ no, sentAt }) =>
        defined({ versionNo: no, sentAt }),
      ),
      versionNo: version.no,
      lines: lines.map((line) =>
        defined({
          lineId: line._id,
          kind: line.kind,
          productId: line.productId,
          text: line.text,
          unit: line.unit,
          quantities: line.quantities.map(({ units, scale }) => ({
            units,
            scale,
          })),
          addedBy: line.addedBy,
        }),
      ),
      files: await Promise.all(
        files.map(async ({ link, document }) => ({
          documentId: document._id,
          title: document.title,
          kind: document.kind,
          mimeType: document.mimeType,
          size: document.size,
          addedBy: link.addedBy,
          by: await nameOf(link.byUserId),
          at: link.at,
          toCustomer: link.toCustomer,
          sent: link.sent,
        })),
      ),
      offer: sees.price
        ? defined({
            lines: lines.map(({ _id, chosen, quantities, discount }) =>
              defined({
                lineId: _id,
                chosen,
                eachSatang: quantities.map(
                  ({ eachSatang }) => eachSatang ?? null,
                ),
                discount,
              }),
            ),
            discount: version.discount,
            terms: version.terms,
            note: version.note,
            money: version.money,
            readyAt: version.readyAt,
            sentAt: version.sentAt,
            // The quotation keeps the ways of the version before until this
            // one goes out.
            sentWays:
              version._id === newest._id && version.sentAt !== undefined
                ? quotation.sentWays
                : [],
            paper: version.paper ?? (await buildPaper(ctx, quotation)),
          })
        : undefined,
      answer: answered && { ...answered, by: await answered.by },
      costs:
        costs === null
          ? undefined
          : lines.flatMap(({ _id }) => {
              const found = costs.get(_id);
              return found
                ? [{ lineId: _id, eachE4: found.eachE4, extras: found.extras }]
                : [];
            }),
      costNote: costNote
        ? {
            text: costNote.text,
            by: await nameOf(costNote.byUserId),
            mine: costNote.byUserId === ctx.tenant.actor._id,
          }
        : undefined,
      lowPrice:
        ask &&
        defined({
          reason: ask.reason,
          by: await nameOf(ask.byUserId),
          at: ask.at,
          answer:
            ask.answer &&
            defined({
              yes: ask.answer.yes,
              words: ask.answer.words,
              by: await nameOf(ask.answer.byUserId),
              at: ask.answer.at,
            }),
        }),
      profit: profit
        ? defined({
            costSatang: profit.costSatang,
            baseSatang: profit.baseSatang,
            profitSatang: profit.profitSatang,
            marginBps: profit.marginBps,
            under: profit.under,
            linesWithoutCost: profit.linesWithoutCost,
            limitBps: profit.limitBps,
            allowed: profit.allowed && {
              by: await nameOf(profit.allowed.byUserId),
              at: profit.allowed.at,
            },
            costLineTaken: version.costLineTaken,
          })
        : undefined,
    });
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
    const found = await ctx.tenantDb
      .byIndex<Doc<"salesQuotationEvents">>(
        "salesQuotationEvents",
        "by_orgId_quotationId_at",
        [{ field: "quotationId", value: quotation._id }],
      )
      .page({
        limit: MAX_PAGE,
        ...(args.cursor === undefined ? {} : { cursor: args.cursor }),
        order: "desc",
      });
    const nameOf = memoizeLookup(
      async (userId: string) => (await ctx.members.displayName(userId)) ?? "—",
    );
    const customerOf = memoizeLookup(() => customerName(ctx, quotation));
    const events = await Promise.all(
      found.page.map(async (event) => {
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
      ...(found.isDone ? {} : { cursor: found.continueCursor }),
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
  returns: v.array(
    v.object({ step, names: v.array(v.string()), more: v.boolean() }),
  ),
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
