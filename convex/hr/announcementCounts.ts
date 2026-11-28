/**
 * Per-notice acknowledgment counters (`hrAnnouncementAcknowledgmentCounts`).
 * They change only inside the same transaction that writes the recipient
 * rows they summarize, so they always match `hrAnnouncementRecipients`.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";

export type AcknowledgmentCounts = Doc<"hrAnnouncementAcknowledgmentCounts">;

export async function acknowledgmentCountsOf(
  ctx: TenantFunctionContext,
  announcementId: string,
) {
  return await ctx.tenantDb
    .byIndex<AcknowledgmentCounts>(
      "hrAnnouncementAcknowledgmentCounts",
      "by_orgId_announcementId",
      [{ field: "announcementId", value: announcementId }],
    )
    .unique();
}

export async function startAcknowledgmentCounts(
  ctx: TenantFunctionContext,
  announcementId: Id<"hrAnnouncements">,
  contentVersion: number,
  recipientCount: number,
  acknowledgedCount = 0,
) {
  const existing = await acknowledgmentCountsOf(ctx, announcementId);
  if (existing) return existing;
  const id = await ctx.tenantDb.insert("hrAnnouncementAcknowledgmentCounts", {
    announcementId,
    contentVersion,
    recipientCount,
    acknowledgedCount,
  });
  return await ctx.tenantDb.get<AcknowledgmentCounts>(
    "hrAnnouncementAcknowledgmentCounts",
    id,
  );
}

/** Call once, when a recipient's first acknowledgment is written. */
export async function countAcknowledgment(
  ctx: TenantFunctionContext,
  announcementId: string,
  contentVersion: number,
) {
  const counts = await acknowledgmentCountsOf(ctx, announcementId);
  if (!counts || counts.contentVersion !== contentVersion) return;
  await ctx.tenantDb.patch("hrAnnouncementAcknowledgmentCounts", counts._id, {
    acknowledgedCount: Math.min(
      counts.recipientCount,
      counts.acknowledgedCount + 1,
    ),
  });
}
