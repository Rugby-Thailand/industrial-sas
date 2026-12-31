/** Steps 5 and 6, Customer contact: send it, and write down the answer. */
import { v } from "convex/values";

import { mutationWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { ok } from "../model/result";
import {
  QUOTATION_LIMITS as LIMITS,
  type EventKind,
  type QuotationStatus,
} from "../model/sales/quotations";
import { readLines } from "./content";
import { readLinks } from "./fileRows";
import { chooseLineGroup, sendByLine } from "./lineSending";
import { buildPaper } from "./paper";
import {
  changeQuotation,
  defined,
  onQuotation,
  outcome,
  quotationArgs,
  refuse,
  todayOf,
  wholeNumber,
  words,
} from "./shared";
import { answerFields, sentWay } from "./validators";

/**
 * Mark the finished version as sent. The first time keeps the paper as it is
 * now, for good; the same version by another way only adds the way. By LINE
 * it goes to the customer's group, once for each version and group
 * (`lineSending.ts`). LINE again after a failure sends it again.
 */
export const send = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onQuotation,
  args: {
    ...quotationArgs,
    way: sentWay,
    /** With LINE. Needed when more than one group can be used. */
    groupId: v.optional(v.id("customerLineGroups")),
  },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "send", args, fields: ["sentWays"] },
      async ({ quotation, version, now, actor, log }) => {
        const byLine = args.way === "LINE";
        if (!byLine && args.groupId) return refuse("FIELD_INVALID", "groupId");
        const today = todayOf(ctx, now);
        if (
          (byLine || version.sentAt === undefined) &&
          (version.terms.validUntil ?? "") < today
        )
          return refuse("VALID_UNTIL_NEEDED", "terms.validUntil");
        const group = byLine
          ? await chooseLineGroup(ctx, quotation, args.groupId)
          : null;
        if (group?.ok === false) return group;
        const queue = async (paper: NonNullable<typeof version.paper>) =>
          group
            ? await sendByLine(ctx, {
                quotation,
                version,
                paper,
                groupId: group.value,
                now,
              })
            : ok(!quotation.sentWays.includes(args.way));

        if (version.sentAt !== undefined) {
          const queued = await queue(version.paper!);
          if (!queued.ok) return queued;
          if (!queued.value) return ok({});
          await log(quotation, "SENT", { way: args.way });
          return ok({
            sentWays: [...new Set([...quotation.sentWays, args.way])],
          });
        }
        const [paper, sentBy, links] = await Promise.all([
          buildPaper(ctx, quotation),
          ctx.members.displayName(actor),
          readLinks(ctx, quotation._id),
        ]);
        const queued = await queue(paper);
        if (!queued.ok) return queued;
        await ctx.tenantDb.patch("salesQuotationVersions", version._id, {
          sentAt: now,
          paper: { ...paper, date: today, ...(sentBy ? { sentBy } : {}) },
        });
        const went = new Set(paper.files.map(({ documentId }) => documentId));
        for (const link of links)
          if (went.has(link.documentId) && !link.sent)
            await ctx.tenantDb.patch("salesQuotationFiles", link._id, {
              sent: true,
            });
        await log(quotation, "SENT", { way: args.way });
        return ok({
          status: "SENT" as const,
          sentWays: [args.way],
          answer: undefined,
          answerBefore: quotation.answer,
          contactUserId: actor,
        });
      },
    ),
});

const ANSWERED = {
  YES: ["ACCEPTED", "ANSWERED_YES"],
  NO: ["LOST", "ANSWERED_NO"],
  CHANGE: ["CHANGE_ASKED", "ANSWERED_CHANGE"],
} as const satisfies Record<string, readonly [QuotationStatus, EventKind]>;

/** What the customer said, written down by hand. */
export const answer = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onQuotation,
  args: {
    ...quotationArgs,
    /** The version they answered, so an old page cannot accept a new price. */
    versionNo: v.number(),
    ...answerFields,
  },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      { action: "answer", args, fields: ["answer"] },
      async ({ quotation, version, now, actor, log }) => {
        if (args.versionNo !== quotation.versionNo)
          return refuse("VERSION_CONFLICT", "versionNo");
        const name = words(args.name, LIMITS.short);
        if (name === null) return refuse("FIELD_INVALID", "name");
        const poNumber = words(args.poNumber, LIMITS.short);
        if (poNumber === null) return refuse("FIELD_INVALID", "poNumber");
        const message = words(args.message, LIMITS.text);
        if (message === null) return refuse("FIELD_INVALID", "message");
        const wishes = args.wishes?.length ? args.wishes : undefined;
        if (args.kind !== "CHANGE" && wishes)
          return refuse("FIELD_INVALID", "wishes");
        if (args.kind === "CHANGE" && !wishes && !message)
          return refuse("FIELD_INVALID", "message");
        if (wishes) {
          const lines = (await readLines(ctx, version._id)).length;
          const places = new Set(wishes.map(({ position }) => position));
          for (const [index, wish] of wishes.entries())
            if (
              places.size !== wishes.length ||
              !wholeNumber(wish.position, 0, lines - 1) ||
              (wish.eachSatang !== undefined &&
                !wholeNumber(wish.eachSatang, 1, LIMITS.eachSatang)) ||
              (wish.quantity !== undefined &&
                (!wholeNumber(wish.quantity.units, 1, LIMITS.quantityUnits) ||
                  !wholeNumber(wish.quantity.scale, 0, LIMITS.quantityScale)))
            )
              return refuse("FIELD_INVALID", `wishes.${index}`);
        }
        const [status, event] = ANSWERED[args.kind];
        await log(quotation, event, {
          text: [name, poNumber, message].filter(Boolean).join("\n"),
        });
        return ok({
          status,
          answer: defined({
            kind: args.kind,
            name,
            poNumber,
            message,
            wishes,
            versionNo: quotation.versionNo,
            byUserId: actor,
            at: now,
          }),
          contactUserId: actor,
        });
      },
    ),
});
