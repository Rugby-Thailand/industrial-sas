import type { FunctionHandle, GenericMutationCtx } from "convex/server";

import type { Id } from "../_generated/dataModel";
import type { DataModel } from "../schema";
import {
  deleteTicketPhoto,
  signTicketPhotoUpload,
  signTicketPhotoView,
  syncTicketPhotoMetadata,
  ticketPhotoKey,
  ticketPhotoMetadata,
  ticketPhotoPrefix,
} from "./ticketPhotoStorage";

/**
 * Convex file storage. Storage IDs are global, not tenant-scoped: a caller
 * must bind a file to a tenant row it owns before trusting it.
 */
interface TenantFileStorage {
  readonly generateUploadUrl: () => Promise<string>;
  readonly getUrl: (id: Id<"_storage">) => Promise<string | null>;
  readonly isJobTicketFileReferenced: (id: Id<"_storage">) => Promise<boolean>;
  readonly metadata: (id: Id<"_storage">) => Promise<{
    readonly _creationTime: number;
    readonly size: number;
    readonly contentType?: string;
  } | null>;
  readonly delete: (id: Id<"_storage">) => Promise<void>;
}

/**
 * Job-ticket photo objects in R2, confined to the caller's organization: every
 * key must start with `org/<orgId>/job-tickets/`, so a tenant cannot sign,
 * read or delete another tenant's object even with a stolen key.
 */
interface TenantPhotoObjects {
  /** A fresh key under this organization's prefix. */
  readonly newKey: () => string;
  /** Presigned PUT (120 s) that R2 accepts only with this type and size. */
  readonly signUpload: (
    key: string,
    contentType: string,
    size: number,
  ) => Promise<string>;
  /** Signed GET (900 s) and when it stops working. */
  readonly signView: (
    key: string,
  ) => Promise<{ readonly url: string; readonly expiresAt: number }>;
  /** Synced metadata, or null until `requestSync` has completed. */
  readonly metadata: (key: string) => Promise<{
    readonly size?: number | undefined;
    readonly contentType?: string | undefined;
  } | null>;
  /** Schedule a HEAD of the object; `onComplete` gets `{ key, bucket, isNew }`. */
  readonly requestSync: (
    key: string,
    onComplete?: FunctionHandle<"mutation">,
  ) => Promise<void>;
  readonly delete: (key: string) => Promise<void>;
}

export async function isJobTicketFileReferenced(
  db: GenericMutationCtx<DataModel>["db"],
  id: Id<"_storage">,
): Promise<boolean> {
  return (
    (await db
      .query("jobTicketAssets")
      .withIndex("by_storageId", (q) => q.eq("storageId", id))
      .first()) !== null
  );
}

/** Available only in an authenticated mutation; queries cannot schedule writes or touch files. */
export interface MutationPorts {
  readonly scheduler: GenericMutationCtx<DataModel>["scheduler"];
  readonly files: TenantFileStorage;
  readonly photos: TenantPhotoObjects;
}

function photoObjects(
  ctx: GenericMutationCtx<DataModel>,
  orgId: Id<"organizations">,
): TenantPhotoObjects {
  const prefix = ticketPhotoPrefix(orgId);
  const own = (key: string) => {
    if (!key.startsWith(prefix) || key.length === prefix.length)
      throw new Error("Photo key outside the organization");
    return key;
  };
  return Object.freeze({
    newKey: () => ticketPhotoKey(orgId),
    signUpload: (key: string, contentType: string, size: number) =>
      signTicketPhotoUpload(own(key), contentType, size),
    signView: (key: string) => signTicketPhotoView(own(key)),
    metadata: (key: string) => ticketPhotoMetadata(ctx, own(key)),
    requestSync: (key: string, onComplete?: FunctionHandle<"mutation">) =>
      syncTicketPhotoMetadata(ctx, own(key), onComplete),
    delete: (key: string) => deleteTicketPhoto(ctx, own(key)),
  });
}

export function mutationPorts(
  ctx: GenericMutationCtx<DataModel>,
  orgId: Id<"organizations">,
): MutationPorts {
  return {
    scheduler: ctx.scheduler,
    files: Object.freeze({
      generateUploadUrl: () => ctx.storage.generateUploadUrl(),
      getUrl: (id: Id<"_storage">) => ctx.storage.getUrl(id),
      isJobTicketFileReferenced: (id: Id<"_storage">) =>
        isJobTicketFileReferenced(ctx.db, id),
      metadata: (id: Id<"_storage">) => ctx.db.system.get("_storage", id),
      delete: (id: Id<"_storage">) => ctx.storage.delete(id),
    }),
    photos: photoObjects(ctx, orgId),
  };
}
