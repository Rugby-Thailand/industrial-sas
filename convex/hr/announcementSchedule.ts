/** Internal-only due worker. Organization and publisher come from the saved job. */
import { internalMutation } from "../_generated/server";
import { v } from "convex/values";
import { HR_PERMISSION } from "../lib/permissions";
import { jobContext } from "./jobContext";
import { publishAnnouncement, canManageAnnouncement } from "./announcements";
import { hrCommand } from "./shared";

export const publishDue = internalMutation({
  args: {
    announcementId: v.id("hrAnnouncements"),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  handler: async (raw, args) => {
    const row = await raw.db.get(args.announcementId);
    if (
      !row ||
      row.status !== "SCHEDULED" ||
      row.version !== args.expectedVersion ||
      row.publishAt === undefined ||
      row.publishAt > Date.now() ||
      row.scheduleError
    )
      return { skipped: true };
    const requestId = `annsched-${row._id}-${row.version}`;
    const ctx = await jobContext(raw, {
      orgId: row.orgId,
      userId: row.scheduledByUserId,
      permissionCode: HR_PERMISSION.announcementsManage,
      source: "announcement-scheduler",
      requestId,
    });
    let error = "SCHEDULE_PUBLISHER_UNAVAILABLE";
    if (ctx && (await canManageAnnouncement(ctx, row))) {
      const result = await hrCommand(ctx, {
        operation: "hr.announcements.scheduledPublish",
        requestId,
        payload: { announcementId: row._id, version: row.version },
        table: "hrAnnouncements",
        replay: async () => null,
        run: () => publishAnnouncement(ctx, row),
      });
      if (result.written) return { published: true };
      error = result.error.code;
    }
    // A business refusal remains visible to HR and requires explicit recovery.
    await raw.db.patch(row._id, {
      scheduleError: error,
      scheduleFailedAt: Date.now(),
      version: row.version + 1,
      updatedAt: Date.now(),
    });
    await raw.db.insert("auditEvents", {
      orgId: row.orgId,
      occurredAt: Date.now(),
      actorKind: "SYSTEM",
      actorPlatformRef: "announcement-scheduler",
      action: "hr.announcements.scheduledPublish",
      entityTable: "hrAnnouncements",
      entityId: row._id,
      outcome: "DENIED",
      requestId,
      changes: [{ field: "scheduleError", to: error }],
    });
    return { published: false, code: error };
  },
});
