import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";
import {
  complaintFields,
  contactFields,
  containerOwner,
  customerAliasFields,
  customerCompanyFields,
  customerFields,
  customerTagFields,
  documentKind,
  requirementFields,
  requirementRule,
  siteFields,
  versionedFields,
} from "./validators";

const customer = { customerId: v.id("customers") };
const status = v.union(v.literal("ACTIVE"), v.literal("ARCHIVED"));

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
    )
    .index("by_orgId_companyId_signColour", byOrg("companyId", "signColour")),
  /** The companies of the organisation whose customers carry their sign. */
  customerCompanies: defineTable(tenantFields(customerCompanyFields)).index(
    "by_orgId_code",
    byOrg("code"),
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
      /** The newest ticket in stock (`customers/activitySummary.ts`). */
      latestJobScanId: v.optional(v.id("finishedGoodsJobScans")),
      latestJobFactoryOrder: v.optional(v.string()),
      latestJobCreatedAt: v.optional(v.number()),
      /** The newest open job on pallets (`convex/lib/latestPalletJob.ts`). */
      latestPalletJob: v.optional(
        v.object({
          jobId: v.id("stockPackJobs"),
          number: v.string(),
          createdAt: v.number(),
        }),
      ),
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
  /**
   * What the customer requires when goods are packed and shipped: one row per
   * customer (`convex/model/customers/requirements.ts`).
   */
  customerRequirements: defineTable(
    tenantFields({
      ...customer,
      ...requirementFields,
      rules: v.array(
        v.object({
          ...requirementRule.fields,
          setByUserId: v.id("users"),
          setAt: v.number(),
        }),
      ),
      /** The customer document these came from, when they came from one. */
      sourceDocumentId: v.optional(v.id("customerDocuments")),
      ...versionedFields,
    }),
  ).index("by_orgId_customerId", byOrg("customerId")),
  /**
   * Where the customer receives goods. `customers.deliveryAddress` stays as
   * the copy of the default site's address, so the list, its filters and
   * search need no second read (`convex/customers/places.ts`).
   */
  customerSites: defineTable(
    tenantFields({
      ...customer,
      ...siteFields,
      receivingContactId: v.optional(v.id("customerContacts")),
      isDefault: v.boolean(),
      status,
      ...versionedFields,
    }),
  ).index("by_orgId_customerId_status", byOrg("customerId", "status")),
  /** Who to call for what. `customers.contact` is the primary one's copy. */
  customerContacts: defineTable(
    tenantFields({
      ...customer,
      ...contactFields,
      siteId: v.optional(v.id("customerSites")),
      isPrimary: v.boolean(),
      status,
      ...versionedFields,
    }),
  ).index("by_orgId_customerId_status", byOrg("customerId", "status")),
  /** Files the customer's rules come from, and packing reference photos. */
  customerDocuments: defineTable(
    tenantFields({
      ...customer,
      kind: documentKind,
      title: v.string(),
      revision: v.optional(v.string()),
      siteId: v.optional(v.id("customerSites")),
      productId: v.optional(v.id("finishedGoodsProducts")),
      /** The version this one replaces, which then reads SUPERSEDED. */
      replacesId: v.optional(v.id("customerDocuments")),
      supersededById: v.optional(v.id("customerDocuments")),
      r2Key: v.string(),
      mimeType: v.string(),
      size: v.number(),
      state: v.union(
        v.literal("PENDING"),
        v.literal("CURRENT"),
        v.literal("SUPERSEDED"),
        v.literal("ARCHIVED"),
        /**
         * Belongs to a customer's order. It may show prices, so it is not on
         * the customer's page: only `convex/sales` opens it, for who sees them.
         */
        v.literal("SALES"),
      ),
      /** A pending upload that never finished is removed after this. */
      expiresAt: v.optional(v.number()),
      ...versionedFields,
    }),
  )
    .index(
      "by_orgId_customerId_state_createdAt",
      byOrg("customerId", "state", "createdAt"),
    )
    .index(
      "by_orgId_customerId_productId_kind_state",
      byOrg("customerId", "productId", "kind", "state"),
    )
    .index("by_orgId_state_expiresAt", byOrg("state", "expiresAt")),
  customerNotes: defineTable(
    tenantFields({
      ...customer,
      text: v.string(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
    }),
  ).index("by_orgId_customerId_createdAt", byOrg("customerId", "createdAt")),
  /** Complaints as the customer raised them, through to the closed action. */
  customerComplaints: defineTable(
    tenantFields({
      ...customer,
      ...complaintFields,
      /** Job numbers affected, as written on the ticket. */
      jobs: v.array(v.string()),
      productIds: v.array(v.id("finishedGoodsProducts")),
      ...versionedFields,
    }),
  ).index("by_orgId_customerId_receivedOn", byOrg("customerId", "receivedOn")),
  /** Racks, boxes and pallets one side lends the other, with their balance. */
  customerContainers: defineTable(
    tenantFields({
      ...customer,
      name: v.string(),
      normalizedName: v.string(),
      owner: containerOwner,
      balance: v.number(),
      status,
      ...versionedFields,
    }),
  )
    .index("by_orgId_customerId_status", byOrg("customerId", "status"))
    .index(
      "by_orgId_customerId_owner_normalizedName",
      byOrg("customerId", "owner", "normalizedName"),
    ),
  customerContainerMoves: defineTable(
    tenantFields({
      ...customer,
      containerId: v.id("customerContainers"),
      direction: v.union(v.literal("IN"), v.literal("OUT")),
      quantity: v.number(),
      balanceAfter: v.number(),
      reference: v.optional(v.string()),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
    }),
  ).index("by_orgId_containerId_createdAt", byOrg("containerId", "createdAt")),
};
