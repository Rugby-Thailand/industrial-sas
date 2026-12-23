/**
 * Delivery sites and contacts. The default site's address and the primary
 * contact are also kept on the customer row (`deliveryAddress`, `contact`):
 * the list, its filters and the customer form read them there. Every write
 * here refreshes those copies, and a write from the form refreshes these rows.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  PLACE_LIMITS,
  contactRoleOf,
  validateContact,
  validateSite,
} from "../model/customers/places";
import { fail, ok } from "../model/result";
import { bumpCustomerCatalogueGeneration } from "./catalogueGeneration";
import {
  childOutcome,
  childWriteArgs,
  customerReadArgs,
  editCustomerRecords,
  readCustomerRecords,
  writeCustomerChild,
} from "./childWrites";
import { contactFields, siteFields } from "./validators";

type Site = Doc<"customerSites">;
type Contact = Doc<"customerContacts">;
type PlaceTable = "customerSites" | "customerContacts";

const activeRows = <Row extends Site | Contact>(
  db: TenantDocumentAccess,
  table: PlaceTable,
  customerId: Id<"customers">,
  limit: number,
) =>
  db
    .byIndex<Row>(table, "by_orgId_customerId_status", [
      { field: "customerId", value: customerId },
      { field: "status", value: "ACTIVE" },
    ])
    .take(limit);

/** Active sites, the default first, then oldest first. */
export async function activeSites(
  db: TenantDocumentAccess,
  customerId: Id<"customers">,
) {
  const rows = await activeRows<Site>(
    db,
    "customerSites",
    customerId,
    PLACE_LIMITS.sites,
  );
  return [...rows].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}
export async function activeContacts(
  db: TenantDocumentAccess,
  customerId: Id<"customers">,
) {
  const rows = await activeRows<Contact>(
    db,
    "customerContacts",
    customerId,
    PLACE_LIMITS.contacts,
  );
  return [...rows].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
}

const ADDRESS_FIELDS = [
  "label",
  "line",
  "subdistrict",
  "district",
  "province",
  "postcode",
] as const;
type Address = NonNullable<Doc<"customers">["deliveryAddress"]>;
type ProfileContact = NonNullable<Doc<"customers">["contact"]>;

function addressOf(source: Address): Address | undefined {
  const entries = ADDRESS_FIELDS.flatMap((field) =>
    source[field] ? [[field, source[field]]] : [],
  );
  return entries.length ? (Object.fromEntries(entries) as Address) : undefined;
}
const profileContactOf = (contact: Contact): ProfileContact | undefined => {
  const { name, position, phone, email } = contact;
  const fields = {
    ...(name ? { name } : {}),
    ...(position ? { role: position } : {}),
    ...(phone ? { phone } : {}),
    ...(email ? { email } : {}),
  };
  return Object.keys(fields).length ? fields : undefined;
};
const contactOf = (contact: ProfileContact) => ({
  ...(contact.name ? { name: contact.name } : {}),
  ...(contact.role ? { position: contact.role } : {}),
  ...(contact.phone ? { phone: contact.phone } : {}),
  ...(contact.email ? { email: contact.email } : {}),
});
/** Flat text fields compared by value; the database keeps no key order. */
export const same = (left: object | undefined, right: object | undefined) => {
  const text = (fields: object = {}) =>
    JSON.stringify(Object.entries(fields).sort());
  return text(left) === text(right);
};

const touched = (
  ctx: TenantFunctionContext,
  row: { readonly version: number },
  now: number,
) => ({
  version: row.version + 1,
  updatedAt: now,
  updatedByUserId: ctx.tenant.actor._id,
});
const stamps = (actor: Id<"users">, now: number) => ({
  createdAt: now,
  createdByUserId: actor,
  updatedAt: now,
  updatedByUserId: actor,
  version: 1,
});

/**
 * Rows for an address and contact saved before sites and contacts existed.
 * Safe to repeat: a customer that already has a site or contact is left alone.
 * `dryRun` only counts them.
 */
export async function materializePlaces(
  db: TenantDocumentAccess,
  customer: Doc<"customers">,
  actor: Id<"users">,
  now: number,
  {
    only,
    dryRun = false,
  }: { readonly only?: PlaceTable; readonly dryRun?: boolean } = {},
): Promise<number> {
  let created = 0;
  const address =
    customer.deliveryAddress && addressOf(customer.deliveryAddress);
  if (
    address &&
    only !== "customerContacts" &&
    !(await activeRows(db, "customerSites", customer._id, 1)).length
  ) {
    if (!dryRun)
      await db.insert("customerSites", {
        customerId: customer._id,
        ...address,
        isDefault: true,
        status: "ACTIVE",
        ...stamps(actor, now),
      });
    created += 1;
  }
  const contact = customer.contact && contactOf(customer.contact);
  if (
    contact &&
    Object.keys(contact).length &&
    only !== "customerSites" &&
    !(await activeRows(db, "customerContacts", customer._id, 1)).length
  ) {
    if (!dryRun)
      await db.insert("customerContacts", {
        customerId: customer._id,
        ...contact,
        role: contactRoleOf(contact.position),
        isPrimary: true,
        status: "ACTIVE",
        ...stamps(actor, now),
      });
    created += 1;
  }
  return created;
}

/** What a site holds that the customer form has no field for. */
const LOGISTICS_FIELDS = [
  "mapUrl",
  "receivingHours",
  "maxVehicle",
  "bookAheadHours",
  "unloading",
  "siteRules",
  "receivingContactId",
] as const;

/** Active contacts and sites forget a site or contact that is going away. */
async function unlinkPlace(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  table: PlaceTable,
  id: string,
  now: number,
) {
  const db = ctx.tenantDb;
  if (table === "customerSites") {
    for (const row of await activeContacts(db, customerId))
      if (row.siteId === id)
        await db.patch("customerContacts", row._id, {
          siteId: undefined,
          ...touched(ctx, row, now),
        });
  } else
    for (const row of await activeSites(db, customerId))
      if (row.receivingContactId === id)
        await db.patch("customerSites", row._id, {
          receivingContactId: undefined,
          ...touched(ctx, row, now),
        });
}

/**
 * The form cleared all this row held. The oldest one left becomes the default
 * or primary, and the customer row then carries that one's copy.
 */
async function retirePlace(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  table: "customerSites" | "customerContacts",
  row: Site | Contact,
  now: number,
) {
  const db = ctx.tenantDb;
  const chosen = table === "customerSites" ? "isDefault" : "isPrimary";
  await db.patch(table, row._id, {
    status: "ARCHIVED",
    [chosen]: false,
    ...touched(ctx, row, now),
  });
  await unlinkPlace(ctx, customerId, table, row._id, now);
  const [next] =
    table === "customerSites"
      ? await activeSites(db, customerId)
      : await activeContacts(db, customerId);
  if (!next) return;
  await db.patch(table, next._id, {
    [chosen]: true,
    ...touched(ctx, next, now),
  });
  await refreshProfileCopy(ctx, customerId, table, now);
}

/** After the customer form changed an address or contact: carry it to its row. */
export async function syncPlacesFromProfile(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  changed: { readonly deliveryAddress: boolean; readonly contact: boolean },
  now: number,
) {
  const db = ctx.tenantDb;
  const customer = await db.get<Doc<"customers">>("customers", customerId);
  if (!customer) return;
  const actor = ctx.tenant.actor._id;
  // The contact goes first: once it is gone, a site that named it as receiver
  // may have nothing left to keep.
  if (changed.contact) {
    await materializePlaces(db, customer, actor, now, {
      only: "customerContacts",
    });
    const [contact] = await activeContacts(db, customerId);
    if (
      contact?.isPrimary &&
      !same(customer.contact, profileContactOf(contact))
    ) {
      const next = customer.contact && contactOf(customer.contact);
      if (next && Object.keys(next).length)
        await db.patch("customerContacts", contact._id, {
          name: next.name,
          position: next.position,
          phone: next.phone,
          email: next.email,
          ...(contact.role === "OTHER"
            ? { role: contactRoleOf(next.position) }
            : {}),
          ...touched(ctx, contact, now),
        });
      else await retirePlace(ctx, customerId, "customerContacts", contact, now);
    }
  }
  if (changed.deliveryAddress) {
    await materializePlaces(db, customer, actor, now, {
      only: "customerSites",
    });
    const [site] = await activeSites(db, customerId);
    const address =
      customer.deliveryAddress && addressOf(customer.deliveryAddress);
    if (site?.isDefault && !same(address, addressOf(site))) {
      if (
        address ||
        LOGISTICS_FIELDS.some((field) => site[field] !== undefined)
      )
        await db.patch("customerSites", site._id, {
          ...Object.fromEntries(
            ADDRESS_FIELDS.map((field) => [field, address?.[field]]),
          ),
          ...touched(ctx, site, now),
        });
      else await retirePlace(ctx, customerId, "customerSites", site, now);
    }
  }
}

/** The customer row's copy of its default site or primary contact. */
async function refreshProfileCopy(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  table: PlaceTable,
  now: number,
) {
  const db = ctx.tenantDb;
  const customer = await db.get<Doc<"customers">>("customers", customerId);
  if (!customer) return;
  let copy: Address | ProfileContact | undefined;
  if (table === "customerSites") {
    const [site] = await activeSites(db, customerId);
    copy = site?.isDefault ? addressOf(site) : undefined;
    if (same(copy, customer.deliveryAddress)) return;
  } else {
    const [contact] = await activeContacts(db, customerId);
    copy = contact?.isPrimary ? profileContactOf(contact) : undefined;
    if (same(copy, customer.contact)) return;
  }
  // A customer form opened before this refuses to save over it.
  await db.patch("customers", customerId, {
    ...(table === "customerSites"
      ? { deliveryAddress: copy }
      : { contact: copy }),
    ...touched(ctx, customer, now),
  });
  // The customer list filters on the address and the contact.
  await bumpCustomerCatalogueGeneration(db);
}

/** Leave exactly one default site or primary contact. */
async function settlePlaces(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  table: "customerSites" | "customerContacts",
  chosenId: string,
  chosen: boolean,
  now: number,
) {
  if (chosen) {
    const rows =
      table === "customerSites"
        ? (await activeSites(ctx.tenantDb, customerId)).filter(
            (row) => row.isDefault,
          )
        : (await activeContacts(ctx.tenantDb, customerId)).filter(
            (row) => row.isPrimary,
          );
    for (const row of rows)
      if (row._id !== chosenId)
        await ctx.tenantDb.patch(table, row._id, {
          ...(table === "customerSites"
            ? { isDefault: false }
            : { isPrimary: false }),
          ...touched(ctx, row, now),
        });
  }
  await refreshProfileCopy(ctx, customerId, table, now);
}

const site = v.object({
  /** Absent: the profile's address, not yet a site row. */
  siteId: v.optional(v.id("customerSites")),
  ...siteFields,
  receivingContactId: v.optional(v.id("customerContacts")),
  isDefault: v.boolean(),
  version: v.number(),
});
const contact = v.object({
  contactId: v.optional(v.id("customerContacts")),
  ...contactFields,
  siteId: v.optional(v.id("customerSites")),
  isPrimary: v.boolean(),
  version: v.number(),
});

const pick = <Row extends object>(row: Row, keys: readonly (keyof Row)[]) =>
  Object.fromEntries(
    keys.flatMap((key) => (row[key] === undefined ? [] : [[key, row[key]]])),
  );

export const getCustomerPlaces = queryWithOrg({
  ...readCustomerRecords,
  args: customerReadArgs,
  returns: v.union(
    v.null(),
    v.object({
      sites: v.array(site),
      contacts: v.array(contact),
      /** For “open now”: the sites' own local time. */
      timezone: v.string(),
    }),
  ),
  handler: async (ctx, { customerId }) => {
    const customer = await ctx.tenantDb.get<Doc<"customers">>(
      "customers",
      customerId,
    );
    if (!customer) return null;
    const [sites, contacts] = await Promise.all([
      activeSites(ctx.tenantDb, customer._id),
      activeContacts(ctx.tenantDb, customer._id),
    ]);
    const address =
      customer.deliveryAddress && addressOf(customer.deliveryAddress);
    const profileContact = customer.contact && contactOf(customer.contact);
    return {
      timezone: ctx.tenant.organization.settings.timezone,
      sites: sites.length
        ? sites.map((row) => ({
            siteId: row._id,
            isDefault: row.isDefault,
            version: row.version,
            ...pick(row, [
              ...(Object.keys(siteFields) as (keyof typeof siteFields)[]),
              "receivingContactId",
            ]),
          }))
        : address
          ? [{ ...address, isDefault: true, version: 0 }]
          : [],
      contacts: contacts.length
        ? contacts.map((row) => ({
            contactId: row._id,
            role: row.role,
            isPrimary: row.isPrimary,
            version: row.version,
            ...pick(row, ["name", "position", "phone", "email", "siteId"]),
          }))
        : profileContact && Object.keys(profileContact).length
          ? [
              {
                ...profileContact,
                role: contactRoleOf(profileContact.position),
                isPrimary: true,
                version: 0,
              },
            ]
          : [],
    };
  },
});

/** Before adding a second place: the profile's own address or contact gets its row. */
async function keepProfilePlace(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  table: PlaceTable,
  now: number,
) {
  const customer = await ctx.tenantDb.get<Doc<"customers">>(
    "customers",
    customerId,
  );
  if (customer)
    await materializePlaces(ctx.tenantDb, customer, ctx.tenant.actor._id, now, {
      only: table,
    });
}

export const saveCustomerSite = mutationWithOrg({
  ...editCustomerRecords,
  args: {
    ...childWriteArgs,
    siteId: v.optional(v.id("customerSites")),
    /** Editing the address that is still only on the profile. */
    fromProfile: v.optional(v.boolean()),
    ...siteFields,
    receivingContactId: v.optional(v.id("customerContacts")),
    isDefault: v.boolean(),
  },
  returns: childOutcome,
  handler: (ctx, args) => {
    let chosen = args.isDefault;
    return writeCustomerChild<Site>(ctx, args, {
      table: "customerSites",
      operation: "customer.site.save",
      documentId: args.siteId,
      fields: async (before, now) => {
        const valid = validateSite(args);
        if (!valid.ok) return valid;
        if (before?.status === "ARCHIVED") return fail({ code: "NOT_FOUND" });
        if (args.receivingContactId) {
          const receiver = await ctx.tenantDb.get<Contact>(
            "customerContacts",
            args.receivingContactId,
          );
          if (
            receiver?.customerId !== args.customerId ||
            receiver.status !== "ACTIVE"
          )
            return fail({ code: "FIELD_INVALID", field: "receivingContactId" });
        }
        if (!before && !args.fromProfile)
          await keepProfilePlace(ctx, args.customerId, "customerSites", now);
        const sites = await activeSites(ctx.tenantDb, args.customerId);
        // The address got its row since this editor opened it.
        if (!before && args.fromProfile && sites.length)
          return fail({ code: "VERSION_CONFLICT" });
        if (!before && sites.length >= PLACE_LIMITS.sites)
          return fail({ code: "TOO_MANY_SITES" });
        // One site is always the default: the first, or the one that was.
        chosen ||=
          before?.isDefault === true || !sites.some((row) => row.isDefault);
        return ok({
          ...Object.fromEntries(
            Object.keys(siteFields).map((field) => [field, undefined]),
          ),
          ...valid.value,
          receivingContactId: args.receivingContactId,
          isDefault: chosen,
          status: "ACTIVE",
        });
      },
      after: (id, now) =>
        settlePlaces(ctx, args.customerId, "customerSites", id, chosen, now),
    });
  },
});

export const saveCustomerContact = mutationWithOrg({
  ...editCustomerRecords,
  args: {
    ...childWriteArgs,
    contactId: v.optional(v.id("customerContacts")),
    fromProfile: v.optional(v.boolean()),
    ...contactFields,
    siteId: v.optional(v.id("customerSites")),
    isPrimary: v.boolean(),
  },
  returns: childOutcome,
  handler: (ctx, args) => {
    let chosen = args.isPrimary;
    return writeCustomerChild<Contact>(ctx, args, {
      table: "customerContacts",
      operation: "customer.contact.save",
      documentId: args.contactId,
      fields: async (before, now) => {
        const valid = validateContact(args);
        if (!valid.ok) return valid;
        if (before?.status === "ARCHIVED") return fail({ code: "NOT_FOUND" });
        if (args.siteId) {
          const place = await ctx.tenantDb.get<Site>(
            "customerSites",
            args.siteId,
          );
          if (
            place?.customerId !== args.customerId ||
            place.status !== "ACTIVE"
          )
            return fail({ code: "FIELD_INVALID", field: "siteId" });
        }
        if (!before && !args.fromProfile)
          await keepProfilePlace(ctx, args.customerId, "customerContacts", now);
        const contacts = await activeContacts(ctx.tenantDb, args.customerId);
        if (!before && args.fromProfile && contacts.length)
          return fail({ code: "VERSION_CONFLICT" });
        if (!before && contacts.length >= PLACE_LIMITS.contacts)
          return fail({ code: "TOO_MANY_CONTACTS" });
        chosen ||=
          before?.isPrimary === true || !contacts.some((row) => row.isPrimary);
        return ok({
          name: undefined,
          position: undefined,
          phone: undefined,
          email: undefined,
          ...valid.value,
          siteId: args.siteId,
          isPrimary: chosen,
          status: "ACTIVE",
        });
      },
      after: (id, now) =>
        settlePlaces(ctx, args.customerId, "customerContacts", id, chosen, now),
    });
  },
});

/** A shipment keeps the name of a removed site, so nothing needs the row back. */
export const removeCustomerSite = mutationWithOrg({
  ...editCustomerRecords,
  args: { ...childWriteArgs, siteId: v.id("customerSites") },
  returns: childOutcome,
  handler: (ctx, args) =>
    writeCustomerChild<Site>(ctx, args, {
      table: "customerSites",
      operation: "customer.site.remove",
      documentId: args.siteId,
      fields: async (before) => {
        if (before?.status === "ARCHIVED") return fail({ code: "NOT_FOUND" });
        const others = (
          await activeSites(ctx.tenantDb, args.customerId)
        ).filter((row) => row._id !== args.siteId);
        if (before?.isDefault && others.length)
          return fail({ code: "SITE_IS_DEFAULT" });
        return ok({ status: "ARCHIVED", isDefault: false });
      },
      after: async (id, now) => {
        await unlinkPlace(ctx, args.customerId, "customerSites", id, now);
        await refreshProfileCopy(ctx, args.customerId, "customerSites", now);
      },
    }),
});

export const removeCustomerContact = mutationWithOrg({
  ...editCustomerRecords,
  args: { ...childWriteArgs, contactId: v.id("customerContacts") },
  returns: childOutcome,
  handler: (ctx, args) =>
    writeCustomerChild<Contact>(ctx, args, {
      table: "customerContacts",
      operation: "customer.contact.remove",
      documentId: args.contactId,
      fields: async (before) => {
        if (before?.status === "ARCHIVED") return fail({ code: "NOT_FOUND" });
        const others = (
          await activeContacts(ctx.tenantDb, args.customerId)
        ).filter((row) => row._id !== args.contactId);
        if (before?.isPrimary && others.length)
          return fail({ code: "CONTACT_IS_PRIMARY" });
        return ok({ status: "ARCHIVED", isPrimary: false });
      },
      after: async (id, now) => {
        await unlinkPlace(ctx, args.customerId, "customerContacts", id, now);
        await refreshProfileCopy(ctx, args.customerId, "customerContacts", now);
      },
    }),
});
