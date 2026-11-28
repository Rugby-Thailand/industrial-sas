/**
 * Operator-run, resumable fill of `hrAnnouncementRecipients.acknowledgmentDue`
 * for recipient rows published before the field existed, so the employee
 * Needs acknowledgment view (an exact index read) includes them.
 *
 * Each call handles at most `MAX_BATCH` announcements; publication caps an
 * audience at 500 recipients, so one call reads and writes at most
 * `MAX_BATCH * 500` recipient rows. Only rows whose field is still missing are
 * written, so rows already set by publication, acknowledgment or archive are
 * never changed and a rerun is a no-op. Organizations are never mixed: the
 * recipient read is keyed by the announcement's own `orgId`.
 *
 * Completion rule: one full pass from an empty cursor with `dryRun: true`
 * reports `missing === 0` and `oversized` empty.
 */
import { v } from "convex/values";

import { internalMutation } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";

export const MAX_BATCH = 4;
const AUDIENCE_LIMIT = 500;

export function acknowledgmentDueOf(
  announcement: Doc<"hrAnnouncements">,
  recipient: Doc<"hrAnnouncementRecipients">,
) {
  return (
    announcement.status === "PUBLISHED" &&
    announcement.acknowledgmentRequired &&
    announcement.publishedVersion === recipient.contentVersion &&
    recipient.acknowledgedAt === undefined
  );
}

export const backfill = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
    dryRun: v.optional(v.boolean()),
  },
  returns: v.object({
    announcements: v.number(),
    missing: v.number(),
    written: v.number(),
    oversized: v.array(v.string()),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const batchSize = args.batchSize ?? MAX_BATCH;
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH)
      throw new Error(`batchSize must be an integer from 1 to ${MAX_BATCH}`);
    const page = await ctx.db
      .query("hrAnnouncements")
      .paginate({ cursor: args.cursor ?? null, numItems: batchSize });
    const report = {
      announcements: page.page.length,
      missing: 0,
      written: 0,
      oversized: [] as string[],
    };
    for (const announcement of page.page) {
      if (
        announcement.status === "DRAFT" ||
        announcement.status === "SCHEDULED"
      )
        continue;
      const recipients = await ctx.db
        .query("hrAnnouncementRecipients")
        .withIndex("by_orgId_announcementId", (q) =>
          q
            .eq("orgId", announcement.orgId)
            .eq("announcementId", announcement._id),
        )
        .take(AUDIENCE_LIMIT + 1);
      if (recipients.length > AUDIENCE_LIMIT) {
        report.oversized.push(announcement._id);
        continue;
      }
      for (const recipient of recipients) {
        if (recipient.acknowledgmentDue !== undefined) continue;
        report.missing += 1;
        if (args.dryRun === true) continue;
        await ctx.db.patch(recipient._id, {
          acknowledgmentDue: acknowledgmentDueOf(announcement, recipient),
        });
        report.written += 1;
      }
    }
    return {
      ...report,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
