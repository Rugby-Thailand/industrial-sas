import { v } from "convex/values";
import { customerLinkSource } from "../lib/validators";
import { CONTACT_ROLES, UNLOADING, VEHICLES } from "../model/customers/places";
import {
  PROBLEM_FIXES,
  PROBLEM_KINDS,
  PROBLEM_STATUSES,
} from "../model/customers/problems";
import { CONTAINER_OWNERS, DOCUMENT_KINDS } from "../model/customers/records";
import {
  PALLET_TYPES,
  RULE_SCOPES,
  SHIPPING_DOCUMENTS,
} from "../model/customers/requirements";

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

/** See `model/customers/floor.ts`. */
export const customerFloor = v.object({
  scan: v.optional(v.boolean()),
  arrive: v.optional(v.boolean()),
  sheet: v.optional(v.boolean()),
});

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
  // The signs of the factory's wall, set only through `signs.ts`.
  companyId: v.optional(v.id("customerCompanies")),
  /** 1–15: the colour of the round sticker, `sign-N`. */
  signColour: v.optional(v.number()),
  /** What is done for this customer although the floor's rules do not ask it. */
  floor: v.optional(customerFloor),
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

const literals = <const Values extends readonly [string, string, ...string[]]>(
  values: Values,
) => v.union(...values.map((value) => v.literal(value as Values[number])));

export const requirementFields = {
  palletType: v.optional(literals(PALLET_TYPES)),
  maxStackHeightMm: v.optional(v.number()),
  mixedLotsAllowed: v.optional(v.boolean()),
  partialDeliveryAllowed: v.optional(v.boolean()),
  documents: v.optional(v.array(literals(SHIPPING_DOCUMENTS))),
  labelNote: v.optional(v.string()),
};
export const requirementRule = v.object({
  text: v.string(),
  appliesTo: literals(RULE_SCOPES),
});
/** What warehouse staff see: the lines, never who wrote them or a contact. */
export const workRequirements = v.object({
  ...requirementFields,
  rules: v.array(requirementRule),
});

const receivingHours = v.array(
  v.object({ days: v.array(v.number()), from: v.string(), to: v.string() }),
);
/** The part of a site a driver or dispatcher needs; no contact. */
export const siteFields = {
  label: v.optional(v.string()),
  line: v.optional(v.string()),
  subdistrict: v.optional(v.string()),
  district: v.optional(v.string()),
  province: v.optional(v.string()),
  postcode: v.optional(v.string()),
  mapUrl: v.optional(v.string()),
  receivingHours: v.optional(receivingHours),
  maxVehicle: v.optional(literals(VEHICLES)),
  bookAheadHours: v.optional(v.number()),
  unloading: v.optional(literals(UNLOADING)),
  siteRules: v.optional(v.string()),
};
export const contactFields = {
  name: v.optional(v.string()),
  role: literals(CONTACT_ROLES),
  position: v.optional(v.string()),
  phone: v.optional(v.string()),
  email: v.optional(v.string()),
};
export const documentKind = literals(DOCUMENT_KINDS);
export const problemKind = literals(PROBLEM_KINDS);
export const problemFix = literals(PROBLEM_FIXES);
export const problemStatus = literals(PROBLEM_STATUSES);
/** What whoever saves a problem fills in. */
export const problemFields = {
  receivedOn: v.string(),
  kind: problemKind,
  /** What the customer said, in their words. */
  words: v.string(),
  /** Pieces. */
  quantity: v.optional(v.number()),
  /** Job numbers affected, as written on the ticket. */
  jobs: v.array(v.string()),
  productIds: v.array(v.id("finishedGoodsProducts")),
  /** Photos, in the order they were added. */
  files: v.array(v.id("customerDocuments")),
};
/**
 * A message of the customer that a problem was saved from. It stays in its
 * chat (`convex/customerLine/kept.ts`), and so does its photo.
 */
export const problemMessage = v.object({
  messageId: v.id("customerLineMessages"),
  photo: v.boolean(),
});
export const containerOwner = literals(CONTAINER_OWNERS);

/** Who changed a versioned customer record, and when. */
export const versionedFields = {
  version: v.number(),
  createdAt: v.number(),
  createdByUserId: v.id("users"),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
};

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

/** The newest job in a warehouse, on a ticket or (without `jobScanId`) on pallets. */
export const customerLatestJob = v.object({
  jobScanId: v.optional(v.id("finishedGoodsJobScans")),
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

export const customerCompanyFields = {
  /** Written on every sign of the company, such as TG. */
  code: v.string(),
  name: v.string(),
  /** 1–15: the colour of the company's heart, `sign-N`. */
  colour: v.number(),
  order: v.number(),
  ...versionedFields,
};
