import { AwsV4Signer } from "aws4fetch";
import type { GenericMutationCtx } from "convex/server";

import { components } from "../_generated/api";
import type { DataModel } from "../schema";

/** True when all four R2_* values are set on this deployment. */
export function r2Configured(): boolean {
  return r2Config() !== undefined;
}

export const MAX_PHOTO_BYTES = 16 * 1024 * 1024;
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PHOTO_CACHE_CONTROL = "private, max-age=31536000, immutable";
const TICKET_PHOTO_UPLOAD_TTL_SECONDS = 120;
const TICKET_PHOTO_VIEW_TTL_SECONDS = 7_200;
const HOUR_MS = 3_600_000;

export function ticketPhotoPrefix(orgId: string): string {
  return `org/${orgId}/job-tickets/`;
}

/** `org/<orgId>/job-tickets/<uuid>`: a fresh object key inside one tenant. */
export function ticketPhotoKey(orgId: string): string {
  return `${ticketPhotoPrefix(orgId)}${crypto.randomUUID()}`;
}

/** Private HR files: request evidence, employee documents, clock selfies. */
export function hrFilePrefix(orgId: string): string {
  return `org/${orgId}/hr/`;
}

/** Customer documents: standards, drawings and packing reference photos. */
export function customerFilePrefix(orgId: string): string {
  return `org/${orgId}/customer-documents/`;
}

/** Files of the chats with customers in LINE, both ways. */
export function chatFilePrefix(orgId: string): string {
  return `org/${orgId}/customer-chats/`;
}

function r2Config() {
  const endpoint = process.env.R2_ENDPOINT?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return;
  return { endpoint, bucket, accessKeyId, secretAccessKey };
}

export class PhotoStorageNotConfigured extends Error {
  constructor() {
    super("R2 photo storage is not configured");
  }
}

function photoSigningOptions(key: string, expiresIn: number) {
  const config = r2Config();
  if (!config) throw new PhotoStorageNotConfigured();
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

/**
 * A stable cache key for this UTC hour, valid through the following hour. With
 * a name the browser saves the file under it instead of showing it.
 */
export async function signTicketPhotoView(
  key: string,
  saveAs?: string,
): Promise<{ readonly url: string; readonly expiresAt: number }> {
  const start = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
  const { url, ...options } = photoSigningOptions(
    key,
    TICKET_PHOTO_VIEW_TTL_SECONDS,
  );
  url.searchParams.set("response-cache-control", PHOTO_CACHE_CONTROL);
  if (saveAs !== undefined)
    url.searchParams.set(
      "response-content-disposition",
      contentDisposition("attachment", saveAs),
    );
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

/** The header that gives a file its name, in any language. */
export const contentDisposition = (
  how: "attachment" | "inline",
  name: string,
) =>
  `${how}; filename*=UTF-8''${encodeURIComponent(
    // Half of an emoji has no encoding.
    name.replace(/\p{Cs}/gu, ""),
  ).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )}`;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Whether a link is a signed one to this organization's own customer
 * document, so an action never sends a provider to any other address.
 */
export function isCustomerFileLink(orgId: string, link: string): boolean {
  const config = r2Config();
  if (!config || !URL.canParse(link)) return false;
  const url = new URL(link);
  const { protocol, hostname, port } = new URL(config.endpoint);
  const folder = `/${customerFilePrefix(orgId)}`;
  return (
    url.protocol === protocol &&
    url.hostname === `${config.bucket}.${hostname}` &&
    url.port === port &&
    !url.username &&
    !url.password &&
    url.pathname.startsWith(folder) &&
    // One generated key, so no encoded separator or parent folder either.
    UUID.test(url.pathname.slice(folder.length)) &&
    url.searchParams.has("X-Amz-Signature")
  );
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
