/**
 * The customer's page of a quotation, opened by a link. THE ONLY FUNCTIONS OF
 * SALES THAT STRANGERS CAN CALL.
 *
 * - Whatever is wrong with a code, the answer is the same `NOT_FOUND`.
 * - They get what is on the paper of the last version that was sent, its note
 *   included, and what they said about it. Each part is named here and has an
 *   exact validator: no id, cost, profit, other version, email address of our
 *   people or word they wrote for themselves. A test compares the whole of it.
 * - Opening never answers anything. An answer names its version.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  httpAction,
  internalMutation,
  mutation as publicMutation,
  type MutationCtx,
} from "../_generated/server";
import { signDocuments } from "../customers";
import { companyLogo } from "../hr";
import { usedInWindow } from "../lib/actionQuota";
import { sha256Hex } from "../lib/idempotency";
import { readBoundedBody } from "../lib/readBoundedBody";
import { requestCaller } from "../lib/requestCaller";
import { mintRequestId } from "../lib/requestId";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { mutationPorts } from "../lib/tenantMutationPorts";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import {
  callerOf,
  isLinkCode,
  isProgram,
  LINK_LIMITS,
  LINK_REFUSALS,
  type LinkRefusal,
} from "../model/sales/links";
import { pricedLine, quotationMoney } from "../model/sales/money";
import { ACTIONS, type QuotationStatus } from "../model/sales/quotations";
import { checkAnswer, isSameAnswer, takeAnswer } from "./answers";
import { defined, todayOf } from "./common";
import { readLines } from "./content";
import { readDocuments } from "./fileRows";
import { versionForCustomer, type Link } from "./links";
import {
  historyOf,
  loadQuotation,
  saveQuotation,
  type Quotation,
  type Version,
} from "./shared";
import {
  answerFields,
  lineDiscount,
  moneyFields,
  paperFields,
  quantityFields,
  termsFields,
  wholeDiscount,
} from "./validators";

const no = (code: LinkRefusal, field?: string) => ({
  ok: false as const,
  code,
  ...(field === undefined ? {} : { field }),
});
const refusal = v.object({
  ok: v.literal(false),
  code: v.union(...LINK_REFUSALS.map((code) => v.literal(code))),
  /** With `FIELD_INVALID`: `name`, `poNumber`, `message` or `wishes.0`. */
  field: v.optional(v.string()),
});

interface Opened {
  readonly ok: true;
  readonly ctx: TenantFunctionContext;
  readonly now: number;
  readonly link: Link;
  readonly quotation: Quotation;
  /** What the customer has, which may not be the newest. */
  readonly version: Version;
  /** A newer one is on its way and may still be taken back. */
  readonly held: boolean;
}

/** What the code opens, for a business and a customer that are active. */
async function find(
  { db, scheduler }: MutationCtx,
  code: string,
  now: number,
): Promise<Opened | null> {
  const codeHash = await sha256Hex(code);
  const route = await db
    .query("salesLinkRoutes")
    .withIndex("by_codeHash", (q) => q.eq("codeHash", codeHash))
    .unique();
  if (!route) return null;
  const organization = await db.get("organizations", route.ownerOrganizationId);
  if (organization?.status !== "ACTIVE") return null;
  const requestId = mintRequestId();
  // Nobody is signed in: there is no person and no right. What asks for one of
  // them fails here, and never guesses.
  const ctx = {
    requestId,
    tenant: { requestId, organization },
    tenantDb: createTenantDocumentAccess(
      { orgId: organization._id, requestId },
      createMutationTenantStorage({ db }, requestId),
    ),
    customerFiles: mutationPorts(scheduler, organization._id).customerFiles,
  } as unknown as TenantFunctionContext;
  const link = await ctx.tenantDb.get<Link>(
    "salesQuotationLinks",
    route.linkId,
  );
  if (!link?.open) return null;
  const quotation = await loadQuotation(ctx, link.quotationId);
  // Nobody works on one that we put away, so the page promises nothing. It
  // opens again when somebody brings the quotation back.
  if (!quotation || quotation.status === "DROPPED") return null;
  const [customer, { version, held }] = await Promise.all([
    ctx.tenantDb.get<Doc<"customers">>("customers", quotation.customerId),
    versionForCustomer(ctx, quotation),
  ]);
  if (customer?.status !== "ACTIVE" || !version?.paper) return null;
  return { ok: true, ctx, now, link, quotation, version, held };
}

/**
 * Every call with a code comes through here and counts. One that cannot be a
 * code costs nothing at all. Codes that open nothing count for the address
 * they come from, and too many of them stop that address before anything is
 * looked up, so it never hears whether the next one is good. The address is
 * kept as a hash until the window ends.
 */
async function opened(
  ctx: MutationCtx,
  code: string,
  use: "looks" | "answers",
): Promise<Opened | ReturnType<typeof no>> {
  if (!isLinkCode(code)) return no("NOT_FOUND");
  const now = Date.now();
  const { ip } = await requestCaller(ctx);
  const callerHash = ip && (await sha256Hex(callerOf(ip)));
  const caller = callerHash
    ? await ctx.db
        .query("salesLinkCallers")
        .withIndex("by_callerHash", (q) => q.eq("callerHash", callerHash))
        .unique()
    : null;
  const { wrong } = LINK_LIMITS;
  const tried = usedInWindow(caller, wrong, now);
  if (!tried) return no("TOO_OFTEN");
  const found = await find(ctx, code, now);
  if (!found) {
    if (caller) await ctx.db.patch("salesLinkCallers", caller._id, tried);
    const callerId =
      caller?._id ??
      (callerHash &&
        (await ctx.db.insert("salesLinkCallers", { callerHash, ...tried })));
    // Once for each window, by whoever starts it.
    const { windowStart } = tried;
    if (callerId && caller?.windowStart !== windowStart)
      await ctx.scheduler.runAt(
        windowStart + wrong.windowMs,
        internal.sales.customerPage.forgetCaller,
        { callerId, windowStart },
      );
    return no("NOT_FOUND");
  }
  const used = usedInWindow(found.link[use], LINK_LIMITS[use], now);
  if (!used) return no("TOO_OFTEN");
  await found.ctx.tenantDb.patch("salesQuotationLinks", found.link._id, {
    [use]: used,
  });
  return found;
}

/** Not when they tried again since: that is the count of the next window. */
export const forgetCaller = internalMutation({
  args: { callerId: v.id("salesLinkCallers"), windowStart: v.number() },
  returns: v.null(),
  handler: async (ctx, { callerId, windowStart }) => {
    const caller = await ctx.db.get("salesLinkCallers", callerId);
    if (caller?.windowStart === windowStart)
      await ctx.db.delete("salesLinkCallers", callerId);
    return null;
  },
});

const { files: _files, ...paperNames } = paperFields;
const paper = v.object({
  number: v.string(),
  versionNo: v.number(),
  /** New with each sending of a version; sent back with answers and files. */
  sentAt: v.number(),
  ...paperNames,
  lines: v.array(
    v.object({
      text: v.string(),
      unit: v.string(),
      quantities: v.array(
        v.object({
          ...quantityFields,
          eachSatang: v.union(v.number(), v.null()),
        }),
      ),
      /** The quantity that counts in the total. */
      chosen: v.number(),
      discount: v.optional(lineDiscount),
      /** Of the chosen quantity, after the discount of this line. */
      netSatang: v.number(),
    }),
  ),
  discount: v.optional(wholeDiscount),
  terms: v.object(termsFields),
  /** Written for the customer: "Note on the paper". */
  note: v.optional(v.string()),
  money: v.object(moneyFields),
  /** `place` asks for the file (`QUOTATION_FILE_PATH`). */
  files: v.array(
    v.object({ place: v.number(), title: v.string(), mimeType: v.string() }),
  ),
});
const state = v.object({
  /** What they may answer now. Empty after a yes or a no, and while we work on
   * another price. */
  can: v.array(answerFields.kind),
  /** The last day of the price is over: `CHANGE` asks for a new one. */
  ended: v.boolean(),
  /** What they said about this version. Words only when they typed them here. */
  answer: v.optional(v.object({ ...answerFields, at: v.number() })),
});

/** The files of the paper that are still for the customer, by their place. */
async function filesOf({ ctx, quotation, version }: Opened) {
  const own = new Map(
    (await readDocuments(ctx, quotation._id)).map((one) => [
      one.document._id,
      one,
    ]),
  );
  return version.paper!.files.flatMap(({ documentId, title }, place) => {
    const found = own.get(documentId);
    return found?.link.toCustomer
      ? [{ place, title, document: found.document }]
      : [];
  });
}

async function paperOf(open: Opened): Promise<typeof paper.type> {
  const { ctx, quotation, version } = open;
  const [lines, files] = await Promise.all([
    readLines(ctx, version._id),
    filesOf(open),
  ]);
  const worked = quotationMoney(
    lines.map(({ quantities, chosen, discount }) => {
      const quantity = quantities[chosen]!;
      return pricedLine(quantity, {
        eachSatang: quantity.eachSatang,
        discount,
      });
    }),
    { discount: version.discount, limitBps: 0 },
  );
  const { date, company, customer, preparedBy, sentBy } = version.paper!;
  return defined({
    number: quotation.number,
    versionNo: version.no,
    sentAt: version.sentAt!,
    date,
    company,
    customer,
    preparedBy,
    sentBy,
    lines: lines.map(({ text, unit, quantities, chosen, discount }, place) =>
      defined({
        text,
        unit,
        quantities: quantities.map(({ units, scale, eachSatang }) => ({
          units,
          scale,
          eachSatang: eachSatang ?? null,
        })),
        chosen,
        discount,
        netSatang: worked!.money.lines[place]!.netSatang,
      }),
    ),
    discount: version.discount,
    terms: version.terms,
    note: version.note,
    money: version.money,
    files: files.map(({ place, title, document: { mimeType } }) => ({
      place,
      title,
      mimeType,
    })),
  });
}

const isEnded = ({ ctx, now, version }: Opened) =>
  (version.terms.validUntil ?? "") < todayOf(ctx, now);
const isOpen = (
  { quotation, version }: Opened,
  from: readonly QuotationStatus[] = ACTIONS.answer.from,
) => quotation.versionId === version._id && from.includes(quotation.status);

function stateOf(
  open: Opened,
  answer: Quotation["answer"] = open.held
    ? open.quotation.answerBefore
    : open.quotation.answer,
): typeof state.type {
  const ended = isEnded(open);
  const mayAnswer = isOpen(open);
  return defined({
    can: (["YES", "CHANGE", "NO"] as const).filter(
      (kind) => mayAnswer && !(kind === "YES" && ended),
    ),
    ended,
    // What our people wrote down may hold words that are not for the customer.
    answer:
      answer?.versionNo === open.version.no
        ? answer.byLink
          ? defined({
              kind: answer.kind,
              name: answer.name,
              poNumber: answer.poNumber,
              message: answer.message,
              wishes: answer.wishes,
              at: answer.at,
            })
          : { kind: answer.kind, at: answer.at }
        : undefined,
  });
}

/**
 * The page. A mutation, so that every try counts and the first time a person
 * opens a version is kept. It changes nothing of the quotation.
 */
export const open = publicMutation({
  args: { code: v.string() },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      paper,
      logo: v.union(
        v.null(),
        v.object({ mimeType: v.string(), base64: v.string() }),
      ),
      state,
    }),
    refusal,
  ),
  handler: async (ctx, { code }) => {
    const found = await opened(ctx, code, "looks");
    if (!found.ok) return found;
    const { link, quotation, version, now } = found;
    const { userAgent } = await requestCaller(ctx);
    if (link.opened?.versionNo !== version.no && !isProgram(userAgent)) {
      await found.ctx.tenantDb.patch("salesQuotationLinks", link._id, {
        opened: { versionNo: version.no, at: now },
      });
      await historyOf(found.ctx, now, { byLink: true })(
        { _id: quotation._id, versionNo: version.no },
        "LINK_OPENED",
      );
    }
    const logo = await companyLogo(found.ctx);
    return {
      ok: true as const,
      paper: await paperOf(found),
      logo: logo && { mimeType: logo.mimeType, base64: logo.base64 },
      state: stateOf(found),
    };
  },
});

/** Yes with a name, no, or a change. The same again does nothing twice. */
export const answer = publicMutation({
  args: {
    code: v.string(),
    /** Of the paper the page shows: an old page cannot accept a new price. */
    versionNo: v.number(),
    /** Of that sending: a re-sent version at another price has a new one. */
    sentAt: v.number(),
    ...answerFields,
  },
  returns: v.union(v.object({ ok: v.literal(true), state }), refusal),
  handler: async (raw, args) => {
    const found = await opened(raw, args.code, "answers");
    if (!found.ok) return found;
    const { ctx, now, link, quotation, version } = found;
    if (args.versionNo !== version.no || args.sentAt !== version.sentAt)
      return no("VERSION_CONFLICT");
    // The newer one may still be taken back, and the page has the one before.
    if (found.held) return no("STEP_IS_OVER");
    const ended = isEnded(found);
    const checked = await checkAnswer(ctx, version, args, {
      mayBeEmpty: ended,
    });
    if (!checked.ok) return no("FIELD_INVALID", checked.error.field);
    const said = checked.value;
    if (said.kind === "YES" && said.name === undefined)
      return no("FIELD_INVALID", "name");
    const before = quotation.answer;
    if (before?.byLink && isSameAnswer(before, version.no, said))
      return { ok: true as const, state: stateOf(found) };
    if (!isOpen(found)) return no("STEP_IS_OVER");
    if (said.kind === "YES" && ended) return no("PRICE_ENDED");

    const by = { byLink: true as const, at: now };
    const patch = await takeAnswer(
      quotation,
      said,
      historyOf(ctx, now, { byLink: true }),
      by,
    );
    const { status } = await saveQuotation(ctx, quotation, { now }, patch);
    await ctx.tenantDb.insert("auditEvents", {
      occurredAt: now,
      actorKind: "SYSTEM" as const,
      actorPlatformRef: `quotation-link:${link._id}`,
      action: "sales.quotation.answerByLink",
      entityTable: "salesQuotations",
      entityId: quotation._id,
      outcome: "ALLOWED" as const,
      requestId: ctx.requestId,
      changes: [{ field: "status" }, { field: "answer" }],
    });
    return {
      ok: true as const,
      state: stateOf(
        { ...found, quotation: { ...quotation, status } },
        patch.answer,
      ),
    };
  },
});

/** One file of the paper, for `file` below. Its address stays on the server. */
export const fileOf = internalMutation({
  args: {
    code: v.string(),
    versionNo: v.number(),
    sentAt: v.number(),
    place: v.number(),
  },
  returns: v.union(
    v.object({ ok: v.literal(true), url: v.string(), title: v.string() }),
    refusal,
  ),
  handler: async (ctx, { code, versionNo, sentAt, place }) => {
    const found = await opened(ctx, code, "looks");
    if (!found.ok) return found;
    const { quotation, version } = found;
    if (versionNo !== version.no || sentAt !== version.sentAt)
      return no("VERSION_CONFLICT");
    const file = (await filesOf(found)).find((one) => one.place === place);
    if (!file) return no("NOT_FOUND");
    const [signed] = await signDocuments(
      found.ctx,
      [file.document._id as Id<"customerDocuments">],
      ({ customerId }) => customerId === quotation.customerId,
    );
    return signed
      ? { ok: true as const, url: signed.url, title: file.title }
      : no("NOT_FOUND");
  },
});

/** The page is on another address than Convex, and sends no cookie. */
const FROM_THE_PAGE = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
  "X-Content-Type-Options": "nosniff",
};
const STATUS: Partial<Record<LinkRefusal, number>> = {
  TOO_OFTEN: 429,
  VERSION_CONFLICT: 409,
};

/**
 * The file itself. It comes through here, as the address of a stored file
 * holds the id of the business. The page posts `{code, versionNo, place}` as
 * text: then the code is in no address and the browser asks nothing before.
 */
export const file = httpAction(async (ctx, request) => {
  const refused = (code: LinkRefusal) =>
    Response.json(no(code), {
      status: STATUS[code] ?? 404,
      headers: FROM_THE_PAGE,
    });
  const body = await readBoundedBody(request, LINK_LIMITS.fileRequestBytes);
  const asked = body && readAsked(body);
  if (!asked) return refused("NOT_FOUND");
  const found = await ctx.runMutation(
    internal.sales.customerPage.fileOf,
    asked,
  );
  if (!found.ok) return refused(found.code);
  const stored = await fetch(found.url);
  if (!stored.ok) return refused("NOT_FOUND");
  return new Response(stored.body, {
    headers: {
      ...FROM_THE_PAGE,
      "Content-Type":
        stored.headers.get("content-type") ?? "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(found.title)}`,
    },
  });
});

function readAsked(body: Uint8Array) {
  try {
    const { code, versionNo, sentAt, place } = JSON.parse(
      new TextDecoder().decode(body),
    ) as Record<string, unknown>;
    return typeof code === "string" &&
      typeof versionNo === "number" &&
      typeof sentAt === "number" &&
      typeof place === "number"
      ? { code, versionNo, sentAt, place }
      : null;
  } catch {
    return null;
  }
}
