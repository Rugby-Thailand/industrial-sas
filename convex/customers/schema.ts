import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";
import {
  customerAliasFields,
  customerFields,
  customerTagFields,
} from "./validators";

export const customerTables = {
  customers: defineTable(
    tenantFields({
      ...customerFields,
      // Decimal length followed by digits sorts sequence codes numerically.
      codeSequenceKey: v.optional(v.string()),
      // Derived newline-joined normalized aliases for zero-extra-read search.
      aliasSearchText: v.optional(v.string()),
      // Derived compact stems for indexed review-candidate lookup past small directories.
      nameStem: v.optional(v.string()),
      legalNameThStem: v.optional(v.string()),
      legalNameEnStem: v.optional(v.string()),
    }),
  )
    .index("by_orgId_code", byOrg("code"))
    .index("by_orgId_status_normalizedName", byOrg("status", "normalizedName"))
    .index("by_orgId_normalizedName", byOrg("normalizedName"))
    .index("by_orgId_codeSequenceKey", byOrg("codeSequenceKey"))
    .index("by_orgId_status_nameStem", byOrg("status", "nameStem"))
    .index(
      "by_orgId_status_legalNameThStem",
      byOrg("status", "legalNameThStem"),
    )
    .index(
      "by_orgId_status_legalNameEnStem",
      byOrg("status", "legalNameEnStem"),
    ),
  customerTags: defineTable(tenantFields(customerTagFields)).index(
    "by_orgId_normalizedName",
    byOrg("normalizedName"),
  ),
  customerCatalogueSignals: defineTable(
    tenantFields({ generation: v.number() }),
  ).index("by_orgId", byOrg()),
  customerAliases: defineTable(tenantFields(customerAliasFields))
    .index("by_orgId_normalizedAlias", byOrg("normalizedAlias"))
    .index(
      "by_orgId_customerId_normalizedAlias",
      byOrg("customerId", "normalizedAlias"),
    ),
  customerWarehouseActivity: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      customerId: v.id("customers"),
      linkedProductCount: v.number(),
      latestJobScanId: v.optional(v.id("finishedGoodsJobScans")),
      latestJobFactoryOrder: v.optional(v.string()),
      latestJobCreatedAt: v.optional(v.number()),
    }),
  )
    .index(
      "by_orgId_customerId_warehouseId",
      byOrg("customerId", "warehouseId"),
    )
    .index(
      "by_orgId_warehouseId_customerId",
      byOrg("warehouseId", "customerId"),
    ),
};
