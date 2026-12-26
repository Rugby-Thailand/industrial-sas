/**
 * Private HR files in R2. An upload is a loose row owned by its uploader
 * until a record claims it; afterwards only that record's readers may open
 * it. Features call `claimAttachments` while saving and `signAttachment`
 * after their own access check.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import { PhotoStorageNotConfigured } from "../lib/ticketPhotoStorage";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { RECORD_FILES, type FileLimit } from "../model/hr/files";
import { fail, holds, type Refusal } from "./shared";

const TYPES = ["image/jpeg", "image/png", "application/pdf"];
const MAX_BYTES = 10 * 1024 * 1024;
type Attachment = Doc<"hrAttachments">;

/** Who may write the record a file is for; anybody may add to their own. */
const WRITER: Partial<Record<Attachment["purpose"], string>> = {
  EMPLOYEE_DOCUMENT: HR_PERMISSION.privateManage,
  WARNING: HR_PERMISSION.warningsManage,
};

/** Sign one upload. Bytes go straight to R2, which enforces type and size. */
export const beginUpload = mutationWithOrg({
  args: {
    fileName: v.string(),
    contentType: v.string(),
    size: v.number(),
    purpose: v.union(
      v.literal("REQUEST"),
      v.literal("EMPLOYEE_DOCUMENT"),
      v.literal("WARNING"),
      v.literal("CLOCK_SELFIE"),
    ),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrAttachments" },
  handler: async (ctx, args) => {
    const writer = WRITER[args.purpose];
    if (writer !== undefined && !(await holds(ctx, writer)))
      return fail("ATTACHMENT_DENIED", "purpose");
    const fileName = args.fileName.trim();
    if (fileName.length === 0 || fileName.length > 200)
      return fail("ATTACHMENT_NAME_INVALID", "fileName");
    if (
      !TYPES.includes(args.contentType) ||
      (args.purpose === "CLOCK_SELFIE" &&
        args.contentType === "application/pdf")
    )
      return fail("ATTACHMENT_TYPE_INVALID", "contentType");
    if (
      !Number.isSafeInteger(args.size) ||
      args.size <= 0 ||
      args.size > MAX_BYTES
    )
      return fail("ATTACHMENT_SIZE_INVALID", "size");
    const files = ctx.hrFiles!;
    const objectKey = files.newKey();
    let uploadUrl: string;
    try {
      uploadUrl = await files.signUpload(
        objectKey,
        args.contentType,
        args.size,
      );
    } catch (error) {
      if (error instanceof PhotoStorageNotConfigured)
        return fail("ATTACHMENT_STORAGE_UNAVAILABLE");
      throw error;
    }
    const attachmentId = await ctx.tenantDb.insert("hrAttachments", {
      objectKey,
      fileName,
      contentType: args.contentType,
      size: args.size,
      purpose: args.purpose,
      uploadedByUserId: ctx.tenant.actor._id,
      createdAt: Date.now(),
    });
    return { written: true as const, attachmentId, uploadUrl };
  },
});

/** Why these files cannot be used by a (new or existing) record, or null. */
export async function attachmentRefusal(
  ctx: TenantFunctionContext,
  ids: readonly Id<"hrAttachments">[],
  purpose: Attachment["purpose"],
  ownerId?: string,
  limit: FileLimit = RECORD_FILES,
): Promise<Refusal | null> {
  if (ids.length > limit.most) return fail(limit.code, "attachmentIds");
  if (new Set(ids).size !== ids.length)
    return fail("ATTACHMENT_INVALID", "attachmentIds");
  for (const id of ids) {
    const row = await ctx.tenantDb.get<Attachment>("hrAttachments", id);
    const usable =
      row?.purpose === purpose &&
      (row.ownerId === undefined
        ? row.uploadedByUserId === ctx.tenant.actor._id
        : row.ownerId === ownerId);
    if (!usable) return fail("ATTACHMENT_INVALID", "attachmentIds");
  }
  return null;
}

/** Bind checked uploads to their saved record (IDs are unique across tables). */
export async function claimAttachments(
  ctx: TenantFunctionContext,
  ids: readonly Id<"hrAttachments">[],
  ownerId: string,
): Promise<void> {
  for (const id of ids)
    await ctx.tenantDb.patch("hrAttachments", id, { ownerId });
}

/**
 * Call only after the owning record's access check; mutations only. `current`
 * is the record's attachment list now: a file taken off the record stays
 * bound to it but no longer opens.
 */
export async function signAttachment(
  ctx: TenantFunctionContext,
  id: string,
  ownerId: string,
  current: readonly string[],
) {
  const row = await ctx.tenantDb.get<Attachment>("hrAttachments", id);
  if (row?.ownerId !== ownerId || !current.includes(id))
    return fail("NOT_FOUND", "attachmentId");
  try {
    const view = await ctx.hrFiles!.signView(row.objectKey);
    return { written: true as const, fileName: row.fileName, ...view };
  } catch (error) {
    if (error instanceof PhotoStorageNotConfigured)
      return fail("ATTACHMENT_STORAGE_UNAVAILABLE");
    throw error;
  }
}

export async function attachmentViews(
  ctx: TenantFunctionContext,
  ids: readonly string[],
) {
  const rows = await Promise.all(
    ids.map((id) => ctx.tenantDb.get<Attachment>("hrAttachments", id)),
  );
  return rows.flatMap((row) =>
    row === null
      ? []
      : [
          {
            id: row._id,
            fileName: row.fileName,
            contentType: row.contentType,
            size: row.size,
          },
        ],
  );
}
