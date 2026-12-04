import type { Doc, Id } from "../_generated/dataModel";
import { v } from "convex/values";
import { mutation, internalMutation } from "../_generated/server";
import { internal } from "../_generated/api";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { consumeActionQuota } from "../lib/actionQuota";
import { verifyUploadReceipt } from "../lib/uploadReceipt";

export const ATTACHMENT_GRACE_MS = 7 * 86_400_000;

const uploadScope = {
  permissionCode: "masterData.storageLayout.manage",
  target: { table: "jobTicketAssets" },
  warehouseId: (args: { warehouseId: Id<"warehouses"> }) => args.warehouseId,
} as const;
const warehouse = { warehouseId: v.id("warehouses") };
const asset = v.object({ assetId: v.id("jobTicketAssets") });
const intentArgs = { ...warehouse, assetId: v.id("jobTicketAssets") };

async function openIntent(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  claimRequired: boolean,
) {
  if (!process.env.UPLOADTHING_TOKEN) return { status: "unavailable" } as const;
  const now = Date.now();
  const quota = await consumeActionQuota(
    ctx.tenantDb,
    ctx.tenant.actor._id,
    { key: "finishedGoods.ticketUpload", limit: 100, windowMs: 86400000 },
    now,
  );
  if (!quota.allowed)
    return { status: "limited", retryAt: now + quota.retryAfterMs } as const;
  const id = await ctx.tenantDb.insert("jobTicketAssets", {
    warehouseId,
    createdByUserId: ctx.tenant.actor._id,
    state: "PENDING",
    expiresAt: now + ATTACHMENT_GRACE_MS,
    ...(claimRequired ? { awaitingRegistration: true } : {}),
  });
  return { status: "pending", assetId: id as Id<"jobTicketAssets"> } as const;
}

/** Existing middleware creates an already-admitted intent. */
export const createIntent = mutationWithOrg({
  ...uploadScope,
  args: warehouse,
  returns: v.union(asset, v.null()),
  handler: async (ctx, args) => {
    const intent = await openIntent(ctx, args.warehouseId, false);
    return intent.status === "pending" ? { assetId: intent.assetId } : null;
  },
});

export const beginUpload = mutationWithOrg({
  ...uploadScope,
  args: warehouse,
  returns: v.union(
    v.object({
      status: v.literal("pending"),
      assetId: v.id("jobTicketAssets"),
    }),
    v.object({ status: v.literal("limited"), retryAt: v.number() }),
    v.object({ status: v.literal("unavailable") }),
  ),
  handler: (ctx, args) => openIntent(ctx, args.warehouseId, true),
});

async function ownedIntent(
  ctx: TenantFunctionContext,
  args: { warehouseId: Id<"warehouses">; assetId: Id<"jobTicketAssets"> },
) {
  const row = await ctx.tenantDb.get<Doc<"jobTicketAssets">>(
    "jobTicketAssets",
    args.assetId,
  );
  return row &&
    row.warehouseId === args.warehouseId &&
    row.createdByUserId === ctx.tenant.actor._id &&
    row.expiresAt > Date.now()
    ? row
    : null;
}

/** Admit the uploader's pending intent for exactly one provider registration. */
export const claimUpload = mutationWithOrg({
  ...uploadScope,
  args: intentArgs,
  returns: v.union(asset, v.null()),
  handler: async (ctx, args) => {
    const row = await ownedIntent(ctx, args);
    if (row?.state !== "PENDING" || !row.awaitingRegistration) return null;
    await ctx.tenantDb.patch("jobTicketAssets", row._id, {
      awaitingRegistration: undefined,
    });
    return { assetId: row._id };
  },
});

/** Recover only a provider-confirmed, attachable photo belonging to this uploader. */
export const resolveUpload = queryWithOrg({
  ...uploadScope,
  args: intentArgs,
  returns: v.union(
    v.object({ assetId: v.id("jobTicketAssets"), url: v.string() }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const row = await ownedIntent(ctx, args);
    return row?.state === "READY" && row.url
      ? { assetId: row._id, url: row.url }
      : null;
  },
});

/** Integration ingress: no session cookie is present in a provider callback.
 * The Next SDK verifies the provider signature first; this second HMAC authenticates
 * the exact callback fields across the Next -> Convex trust boundary. Never trust
 * browser serverData, a URL, or possession of an asset ID as proof of upload.
 */
export const finalizeUpload = mutation({
  args: {
    assetId: v.id("jobTicketAssets"),
    fileKey: v.string(),
    url: v.string(),
    size: v.number(),
    mimeType: v.string(),
    signature: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!(await verifyUploadReceipt(args, args.signature)))
      throw new Error("Upload receipt invalid");
    const asset = await ctx.db.get(args.assetId);
    if (!asset || asset.state === "DELETING" || asset.expiresAt <= Date.now())
      throw new Error("Upload intent expired");
    if (
      !/^[a-zA-Z0-9._-]{1,256}$/.test(args.fileKey) ||
      !["image/jpeg", "image/png", "image/webp"].includes(args.mimeType) ||
      !Number.isSafeInteger(args.size) ||
      args.size < 1 ||
      args.size > 16 * 1024 * 1024
    )
      throw new Error("Upload metadata invalid");
    const url = new URL(args.url);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== `/f/${args.fileKey}` ||
      url.search ||
      url.hash ||
      !(url.hostname.endsWith(".ufs.sh") || url.hostname === "utfs.io")
    )
      throw new Error("Upload URL invalid");
    if (asset.state !== "PENDING") {
      if (
        asset.fileKey !== args.fileKey ||
        asset.url !== args.url ||
        asset.size !== args.size ||
        asset.mimeType !== args.mimeType
      )
        throw new Error("Upload already finalized");
      return null;
    }
    await ctx.db.patch(asset._id, {
      state: "READY",
      fileKey: args.fileKey,
      url: args.url,
      size: args.size,
      mimeType: args.mimeType,
    });
    return null;
  },
});

/** Tenant-indexed bounded claim; ATTACHED rows are never eligible. */
export const claimExpired = internalMutation({
  args: { orgId: v.id("organizations") },
  handler: async (ctx, args) => {
    const expired = [];
    const now = Date.now();
    for (const state of ["DELETING", "PENDING", "READY"] as const) {
      const rows = await ctx.db
        .query("jobTicketAssets")
        .withIndex("by_orgId_state_expiresAt", (q) =>
          q.eq("orgId", args.orgId).eq("state", state).lte("expiresAt", now),
        )
        .take(20);
      for (const row of rows) {
        // A DELETING row's eligibility time also orders its retries. Move a
        // claimed retry behind waiting rows so persistent failures cannot
        // monopolize the next run's twenty slots.
        await ctx.db.patch(row._id, {
          state: "DELETING",
          ...(state === "DELETING" ? { expiresAt: now } : {}),
        });
        expired.push({
          assetId: row._id,
          fileKey: row.fileKey ?? null,
          // An earlier provider request may have succeeded without an answer.
          retry: state === "DELETING",
        });
      }
    }
    return expired;
  },
});
export const finishDeletion = internalMutation({
  args: { assetId: v.id("jobTicketAssets") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.assetId);
    if (row?.state === "DELETING") await ctx.db.delete(row._id);
  },
});
export const dispatchCleanup = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    const page = await ctx.db
      .query("organizations")
      .paginate({ cursor: args.cursor ?? null, numItems: 20 });
    for (const org of page.page)
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.attachmentCleanup.cleanup,
        { orgId: org._id },
      );
    if (!page.isDone)
      await ctx.scheduler.runAfter(
        1000,
        internal.finishedGoods.attachments.dispatchCleanup,
        { cursor: page.continueCursor },
      );
    return null;
  },
});
