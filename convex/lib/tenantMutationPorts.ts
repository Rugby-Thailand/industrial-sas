import type { GenericMutationCtx, GenericQueryCtx } from "convex/server";

import type { Id } from "../_generated/dataModel";
import type { DataModel } from "../schema";
import {
  chatFilePrefix,
  customerFilePrefix,
  hrFilePrefix,
  signTicketPhotoUpload,
  signTicketPhotoView,
  ticketPhotoKey,
  ticketPhotoPrefix,
} from "./ticketPhotoStorage";
import { spendUsdThbRate } from "./usdThbRate";
import type { SpendRate } from "../model/chat/agents";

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
  /**
   * Signed GET (at least one hour) and when it stops working. With a name the
   * browser saves the file under it.
   */
  readonly signView: (
    key: string,
    saveAs?: string,
  ) => Promise<{ readonly url: string; readonly expiresAt: number }>;
}

/** Available only in an authenticated mutation; queries cannot schedule writes or touch files. */
export interface MutationPorts {
  readonly scheduler: GenericMutationCtx<DataModel>["scheduler"];
  readonly photos: TenantPhotoObjects;
  /** The same confinement for private HR files, under their own prefix. */
  readonly hrFiles: TenantPhotoObjects;
  /** The same confinement for customer documents, under their own prefix. */
  readonly customerFiles: TenantPhotoObjects;
  /** The same confinement for files of customers' chats in LINE. */
  readonly chatFiles: TenantPhotoObjects;
}

function photoObjects(
  prefix: string,
  newKey = () => `${prefix}${crypto.randomUUID()}`,
): TenantPhotoObjects {
  const own = (key: string) => {
    if (!key.startsWith(prefix) || key.length === prefix.length)
      throw new Error("Photo key outside the organization");
    return key;
  };
  return Object.freeze({
    newKey,
    signUpload: (key: string, contentType: string, size: number) =>
      signTicketPhotoUpload(own(key), contentType, size),
    signView: (key: string, saveAs?: string) =>
      signTicketPhotoView(own(key), saveAs),
  });
}

export function mutationPorts(
  scheduler: MutationPorts["scheduler"],
  orgId: Id<"organizations">,
): MutationPorts {
  return {
    scheduler,
    photos: photoObjects(ticketPhotoPrefix(orgId), () => ticketPhotoKey(orgId)),
    hrFiles: photoObjects(hrFilePrefix(orgId)),
    customerFiles: photoObjects(customerFilePrefix(orgId)),
    chatFiles: photoObjects(chatFilePrefix(orgId)),
  };
}

/** Global, public facts any tenant function may read; no tenant data. */
export interface ReadPorts {
  /** The USD/THB rate Staff LINE agent spend is priced at now. */
  readonly usdThbRate: () => Promise<SpendRate>;
}

export type TenantPorts = ReadPorts & Partial<MutationPorts>;

/** Read ports always; mutation ports only in an authenticated mutation. */
export function tenantPorts(
  ctx: GenericQueryCtx<DataModel> | GenericMutationCtx<DataModel>,
  orgId: Id<"organizations">,
  mutation: boolean,
): TenantPorts {
  return {
    usdThbRate: () => spendUsdThbRate(ctx.db, Date.now()),
    ...(mutation && "scheduler" in ctx
      ? mutationPorts(ctx.scheduler, orgId)
      : {}),
  };
}
