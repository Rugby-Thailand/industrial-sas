import { v } from "convex/values";
import { customerLinkSource } from "../lib/validators";

export { customerLinkSource };

export const customerStatus = v.union(
  v.literal("ACTIVE"),
  v.literal("ARCHIVED"),
);

export const customerLinkArg = v.union(
  v.object({ action: v.literal("KEEP") }),
  v.object({ action: v.literal("SET"), customerId: v.id("customers") }),
  v.object({ action: v.literal("CLEAR") }),
);

export const customerAliasFields = {
  customerId: v.id("customers"),
  alias: v.string(),
  normalizedAlias: v.string(),
  exampleJobScanId: v.optional(v.id("finishedGoodsJobScans")),
  approvedAt: v.number(),
  approvedByUserId: v.id("users"),
};

const establishment = v.union(
  v.object({ kind: v.literal("HEAD_OFFICE") }),
  v.object({ kind: v.literal("BRANCH"), code: v.string() }),
);

const deliveryAddress = v.object({
  label: v.optional(v.string()),
  line: v.optional(v.string()),
  subdistrict: v.optional(v.string()),
  district: v.optional(v.string()),
  province: v.optional(v.string()),
  postcode: v.optional(v.string()),
});

const contact = v.object({
  name: v.optional(v.string()),
  role: v.optional(v.string()),
  phone: v.optional(v.string()),
  email: v.optional(v.string()),
});

export const editableCustomerFields = {
  name: v.string(),
  legalNameTh: v.optional(v.string()),
  legalNameEn: v.optional(v.string()),
  taxId: v.optional(v.string()),
  establishment: v.optional(establishment),
  deliveryAddress: v.optional(deliveryAddress),
  contact: v.optional(contact),
  notes: v.optional(v.string()),
};

export const customerFields = {
  ...editableCustomerFields,
  code: v.string(),
  normalizedName: v.string(),
  status: customerStatus,
  version: v.number(),
  createdAt: v.number(),
  createdByUserId: v.id("users"),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
  archivedAt: v.optional(v.number()),
  archivedByUserId: v.optional(v.id("users")),
  // Set only through setCustomerTags; the edit form leaves it alone.
  tagIds: v.optional(v.array(v.id("customerTags"))),
};

export const customerTagFields = {
  name: v.string(),
  normalizedName: v.string(),
  /** 1–7: the user-picked category colour `cat-N`. */
  colour: v.number(),
  createdAt: v.number(),
  createdByUserId: v.id("users"),
};

export const customerTag = v.object({
  tagId: v.id("customerTags"),
  name: v.string(),
  colour: v.number(),
});

const presenceField = v.union(
  v.literal("contact"),
  v.literal("phone"),
  v.literal("address"),
  v.literal("taxId"),
  v.literal("notes"),
);

export const customerFilters = v.object({
  match: v.union(v.literal("all"), v.literal("any")),
  conditions: v.array(
    v.union(
      v.object({
        field: v.literal("tags"),
        op: v.union(v.literal("any"), v.literal("all"), v.literal("none")),
        // Plain strings: a stale or mistyped ID from a URL matches nothing
        // instead of failing the whole list.
        tagIds: v.array(v.string()),
      }),
      v.object({
        field: v.literal("province"),
        op: v.union(v.literal("contains"), v.literal("empty")),
        text: v.optional(v.string()),
      }),
      v.object({
        field: presenceField,
        op: v.union(v.literal("set"), v.literal("empty")),
      }),
    ),
  ),
});

/** What an opened row and its bookmarked columns show, for one listed customer. */
export const customerRowDetail = v.object({
  customerId: v.id("customers"),
  version: v.number(),
  tagIds: v.array(v.id("customerTags")),
  contact: v.optional(contact),
  deliveryAddress: v.optional(deliveryAddress),
  notes: v.optional(v.string()),
  taxId: v.optional(v.string()),
  establishment: v.optional(establishment),
});

export const customerLatestJob = v.object({
  jobScanId: v.id("finishedGoodsJobScans"),
  factoryOrder: v.string(),
  createdAt: v.number(),
  warehouseId: v.id("warehouses"),
});

export const customerSummary = v.object({
  customerId: v.id("customers"),
  code: v.string(),
  name: v.string(),
  status: customerStatus,
  province: v.optional(v.string()),
});

export const customerDetailFields = {
  ...customerFields,
  orgId: v.id("organizations"),
  _id: v.id("customers"),
  _creationTime: v.number(),
  customerId: v.id("customers"),
};
