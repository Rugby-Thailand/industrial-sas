/** Jobs that came from another system, and what each import did. */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";
import { stamps, warehouse } from "./schemaFields";

/** What another system said of a job; a field it did not name is left out. */
const importedFields = {
  number: v.optional(v.string()),
  customerId: v.optional(v.id("customers")),
  productId: v.optional(v.id("finishedGoodsProducts")),
  productText: v.optional(v.string()),
  ordered: v.optional(v.number()),
  orderedFirst: v.optional(v.number()),
  perPallet: v.optional(v.number()),
  deliveryOn: v.optional(v.string()),
};
export const imported = v.object({
  ...importedFields,
  importId: v.id("stockJobImports"),
});
/** A row of an import that was not saved, and why. */
const skippedRow = v.object({
  ref: v.number(),
  number: v.string(),
  code: v.string(),
  values: v.optional(v.record(v.string(), v.union(v.string(), v.number()))),
});

export const jobImportTables = {
  /** One import of jobs from another system, so it can be taken back. */
  stockJobImports: defineTable(
    tenantFields({
      ...warehouse,
      /** What the sender calls it. */
      label: v.optional(v.string()),
      ...stamps,
      /** Rows that were sent; `MAX_JOB_ROWS` holds for them. */
      rows: v.number(),
      added: v.number(),
      changed: v.number(),
      same: v.number(),
      /** The first of them; `skippedCount` counts all. */
      skipped: v.array(skippedRow),
      skippedCount: v.number(),
      takenBackAt: v.optional(v.number()),
      /** Jobs that had to stay when it was taken back. */
      kept: v.optional(v.number()),
    }),
  ).index("by_orgId_warehouseId_createdAt", byOrg("warehouseId", "createdAt")),
  /** What an import did to one job. */
  stockJobImportChanges: defineTable(
    tenantFields({
      ...warehouse,
      importId: v.id("stockJobImports"),
      jobId: v.id("stockPackJobs"),
      /** Taken back, or left as it is. */
      done: v.boolean(),
      created: v.boolean(),
      /** The last "pallet 3" then: more since means packed since. */
      lastNo: v.number(),
      /** Pieces that had left then. */
      left: v.number(),
      /** The fields of the job that the import set, before and after. */
      before: v.object(importedFields),
      after: v.object(importedFields),
      importedBefore: v.optional(imported),
      importKeyBefore: v.optional(v.string()),
    }),
  )
    .index("by_orgId_importId_done", byOrg("importId", "done"))
    .index("by_orgId_importId_jobId", byOrg("importId", "jobId")),
};
