import type { GenericMutationCtx } from "convex/server";

import type { Id } from "../_generated/dataModel";
import type { DataModel } from "../schema";
import {
  signTicketPhotoUpload,
  signTicketPhotoView,
  ticketPhotoKey,
  ticketPhotoPrefix,
} from "./ticketPhotoStorage";

/**
 * Job-ticket photo objects in R2, confined to the caller's organization: every
 * key must start with `org/<orgId>/job-tickets/`, so a tenant cannot sign or
 * read another tenant's object even with a stolen key.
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
  /** Signed GET (at least one hour) and when it stops working. */
  readonly signView: (
    key: string,
  ) => Promise<{ readonly url: string; readonly expiresAt: number }>;
}

/** Available only in an authenticated mutation; queries cannot schedule writes or touch files. */
export interface MutationPorts {
  readonly scheduler: GenericMutationCtx<DataModel>["scheduler"];
  readonly photos: TenantPhotoObjects;
}

function photoObjects(orgId: Id<"organizations">): TenantPhotoObjects {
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
  });
}

export function mutationPorts(
  scheduler: MutationPorts["scheduler"],
  orgId: Id<"organizations">,
): MutationPorts {
  return {
    scheduler,
    photos: photoObjects(orgId),
  };
}
