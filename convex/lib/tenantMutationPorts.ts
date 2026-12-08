import type { GenericMutationCtx } from "convex/server";

import type { Id } from "../_generated/dataModel";
import type { DataModel } from "../schema";

/**
 * Convex file storage. Storage IDs are global, not tenant-scoped: a caller
 * must bind a file to a tenant row it owns before trusting it.
 */
export interface TenantFileStorage {
  readonly generateUploadUrl: () => Promise<string>;
  readonly getUrl: (id: Id<"_storage">) => Promise<string | null>;
  readonly metadata: (id: Id<"_storage">) => Promise<{
    readonly _creationTime: number;
    readonly size: number;
    readonly contentType?: string;
  } | null>;
  readonly delete: (id: Id<"_storage">) => Promise<void>;
}

/** Available only in an authenticated mutation; queries cannot schedule writes or touch files. */
export interface MutationPorts {
  readonly scheduler: GenericMutationCtx<DataModel>["scheduler"];
  readonly files: TenantFileStorage;
}

export function mutationPorts(
  ctx: GenericMutationCtx<DataModel>,
): MutationPorts {
  return {
    scheduler: ctx.scheduler,
    files: Object.freeze({
      generateUploadUrl: () => ctx.storage.generateUploadUrl(),
      getUrl: (id: Id<"_storage">) => ctx.storage.getUrl(id),
      metadata: (id: Id<"_storage">) => ctx.db.system.get("_storage", id),
      delete: (id: Id<"_storage">) => ctx.storage.delete(id),
    }),
  };
}
