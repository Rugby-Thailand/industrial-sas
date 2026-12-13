import { AwsV4Signer } from "aws4fetch";
import type { GenericMutationCtx } from "convex/server";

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
  return r2Config() !== undefined;
}

export const MAX_PHOTO_BYTES = 16 * 1024 * 1024;
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PHOTO_CACHE_CONTROL = "private, max-age=31536000, immutable";
export const TICKET_PHOTO_UPLOAD_TTL_SECONDS = 120;
export const TICKET_PHOTO_VIEW_TTL_SECONDS = 7_200;
const HOUR_MS = 3_600_000;

export function ticketPhotoPrefix(orgId: string): string {
  return `org/${orgId}/job-tickets/`;
}

/** `org/<orgId>/job-tickets/<uuid>`: a fresh object key inside one tenant. */
export function ticketPhotoKey(orgId: string): string {
  return `${ticketPhotoPrefix(orgId)}${crypto.randomUUID()}`;
}

function r2Config() {
  const endpoint = process.env.R2_ENDPOINT?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return;
  return { endpoint, bucket, accessKeyId, secretAccessKey };
}

function photoSigningOptions(key: string, expiresIn: number) {
  const config = r2Config();
  if (!config) throw new Error("R2 photo storage is not configured");
  const { endpoint, bucket, accessKeyId, secretAccessKey } = config;
  const url = new URL(endpoint);
  url.hostname = `${bucket}.${url.hostname}`;
  url.pathname = `/${key}`;
  url.searchParams.set("X-Amz-Expires", String(expiresIn));
  return {
    url,
    accessKeyId,
    secretAccessKey,
    region: "auto",
    service: "s3",
    signQuery: true,
  };
}

/** Sign both headers so R2 rejects a PUT with any other type or length. */
export async function signTicketPhotoUpload(
  key: string,
  contentType: string,
  size: number,
): Promise<string> {
  const { url, ...options } = photoSigningOptions(
    key,
    TICKET_PHOTO_UPLOAD_TTL_SECONDS,
  );
  const signer = new AwsV4Signer({
    ...options,
    url: url.href,
    method: "PUT",
    allHeaders: true,
    headers: { "Content-Type": contentType, "Content-Length": String(size) },
  });
  return (await signer.sign()).url.href;
}

/** Server-side copy only. Never expose a key to readers before HEAD succeeds. */
export async function putVerifiedTicketPhoto(
  key: string,
  contentType: string,
  body: Uint8Array<ArrayBuffer>,
  signal: AbortSignal,
): Promise<boolean> {
  const { url, ...options } = photoSigningOptions(
    key,
    TICKET_PHOTO_UPLOAD_TTL_SECONDS,
  );
  const request = async (method: "PUT" | "HEAD") => {
    const signer = new AwsV4Signer({
      ...options,
      url: url.href,
      method,
      allHeaders: true,
      ...(method === "PUT"
        ? {
            body,
            headers: {
              "Content-Type": contentType,
              "Content-Length": String(body.byteLength),
              "Cache-Control": PHOTO_CACHE_CONTROL,
            },
          }
        : {}),
    });
    const signed = await signer.sign();
    return fetch(signed.url.href, {
      method,
      headers: signed.headers,
      body: signed.body ?? null,
      signal,
      redirect: "error",
    });
  };
  const put = await request("PUT");
  await put.body?.cancel();
  if (!put.ok) return false;
  const head = await request("HEAD");
  return (
    head.ok && head.headers.get("content-length") === String(body.byteLength)
  );
}

/** A stable cache key for this UTC hour, valid through the following hour. */
export async function signTicketPhotoView(
  key: string,
): Promise<{ readonly url: string; readonly expiresAt: number }> {
  const start = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
  const { url, ...options } = photoSigningOptions(
    key,
    TICKET_PHOTO_VIEW_TTL_SECONDS,
  );
  url.searchParams.set("response-cache-control", PHOTO_CACHE_CONTROL);
  const signer = new AwsV4Signer({
    ...options,
    url: url.href,
    method: "GET",
    datetime: new Date(start).toISOString().replace(/[:-]|\.000/g, ""),
  });
  return {
    url: (await signer.sign()).url.href,
    expiresAt: start + TICKET_PHOTO_VIEW_TTL_SECONDS * 1000,
  };
}

/*
 * Component calls pass only the key: the component reads R2_* from its own
 * env (convex.config.ts). The R2 client's helpers forward the credentials as
 * function arguments, and its `deleteObject` would then store them in the
 * action retrier's queued arguments.
 */
type MutationCtx = GenericMutationCtx<DataModel>;

/** Drop the metadata row and delete the object with the component's retrier. */
export async function deleteTicketPhoto(
  ctx: Pick<MutationCtx, "runMutation">,
  key: string,
): Promise<void> {
  await ctx.runMutation(components.r2.lib.deleteObject, { key });
}
