import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { R2 } from "@convex-dev/r2";
import type { FunctionHandle, GenericMutationCtx } from "convex/server";

import { components } from "../_generated/api";
import type { DataModel } from "../schema";

/** Where new job-ticket photos go. Anything but `r2` keeps Convex Storage. */
export type JobPhotoStorage = "convex" | "r2";

export function parseJobPhotoStorage(
  value: string | undefined,
): JobPhotoStorage {
  return value?.trim() === "r2" ? "r2" : "convex";
}

/** The `JOB_PHOTO_STORAGE` deployment flag (`convex` default | `r2`). */
export function jobPhotoStorage(): JobPhotoStorage {
  return parseJobPhotoStorage(process.env.JOB_PHOTO_STORAGE);
}

/** True when all four R2_* values are set on this deployment. */
export function r2Configured(): boolean {
  return [
    "R2_BUCKET",
    "R2_ENDPOINT",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
  ].every((name) => Boolean(process.env[name]?.trim()));
}

export const TICKET_PHOTO_UPLOAD_TTL_SECONDS = 120;
export const TICKET_PHOTO_VIEW_TTL_SECONDS = 900;

export function ticketPhotoPrefix(orgId: string): string {
  return `org/${orgId}/job-tickets/`;
}

/** `org/<orgId>/job-tickets/<uuid>`: a fresh object key inside one tenant. */
export function ticketPhotoKey(orgId: string): string {
  return `${ticketPhotoPrefix(orgId)}${crypto.randomUUID()}`;
}

let cached: R2 | undefined;
/** Reads R2_* from the deployment env on first use; signing needs no ctx. */
function r2(): R2 {
  return (cached ??= new R2(components.r2));
}

/**
 * Presigned PUT that binds the object's type and size: R2 refuses a body whose
 * Content-Type or Content-Length differs. The S3 presigner never signs
 * content-type unless it is named in `signableHeaders`.
 */
export async function signTicketPhotoUpload(
  key: string,
  contentType: string,
  size: number,
): Promise<string> {
  const client = r2();
  return await getSignedUrl(
    client.client,
    new PutObjectCommand({
      Bucket: client.config.bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: size,
    }),
    {
      expiresIn: TICKET_PHOTO_UPLOAD_TTL_SECONDS,
      signableHeaders: new Set(["content-type", "content-length"]),
    },
  );
}

/** Short-lived signed GET. Never cache it in a query result. */
export async function signTicketPhotoView(
  key: string,
): Promise<{ readonly url: string; readonly expiresAt: number }> {
  const expiresAt = Date.now() + TICKET_PHOTO_VIEW_TTL_SECONDS * 1000;
  const url = await r2().getUrl(key, {
    expiresIn: TICKET_PHOTO_VIEW_TTL_SECONDS,
  });
  return { url, expiresAt };
}

/*
 * Component calls pass only the key: the component reads R2_* from its own
 * env (convex.config.ts). The R2 client's helpers forward the credentials as
 * function arguments, and its `deleteObject` would then store them in the
 * action retrier's queued arguments.
 */
type MutationCtx = GenericMutationCtx<DataModel>;

/** Metadata the component synced from R2, or null before the first sync. */
export async function ticketPhotoMetadata(
  ctx: Pick<MutationCtx, "runQuery">,
  key: string,
): Promise<{
  readonly size?: number | undefined;
  readonly contentType?: string | undefined;
} | null> {
  const row = await ctx.runQuery(components.r2.lib.getMetadata, { key });
  return row ? { size: row.size, contentType: row.contentType } : null;
}

/**
 * Ask the component to HEAD the object and store its metadata. `onComplete`
 * is a mutation handle called with `{ key, bucket, isNew }` afterwards.
 */
export async function syncTicketPhotoMetadata(
  ctx: Pick<MutationCtx, "scheduler">,
  key: string,
  onComplete?: FunctionHandle<"mutation">,
): Promise<void> {
  await ctx.scheduler.runAfter(0, components.r2.lib.syncMetadata, {
    key,
    ...(onComplete === undefined ? {} : { onComplete }),
  });
}

/** Drop the metadata row and delete the object with the component's retrier. */
export async function deleteTicketPhoto(
  ctx: Pick<MutationCtx, "runMutation">,
  key: string,
): Promise<void> {
  await ctx.runMutation(components.r2.lib.deleteObject, { key });
}
