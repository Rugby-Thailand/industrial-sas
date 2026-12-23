/**
 * A customer's packing and shipping requirements. Anyone who reads customers
 * sees who set each rule; warehouse staff get only the lines, through the
 * record or product they are working on (`readWorkCustomers`).
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { siteName } from "../model/customers/places";
import { validateRequirements } from "../model/customers/requirements";
import { fail, ok } from "../model/result";
import {
  childOutcome,
  childWriteArgs,
  customerReadArgs,
  editCustomerRecords,
  memberNames,
  readCustomerRecords,
  writeCustomerChild,
} from "./childWrites";
import { activeSites } from "./places";
import {
  requirementFields,
  requirementRule,
  siteFields,
  workRequirements,
} from "./validators";

type Row = Doc<"customerRequirements">;

const requirementsOf = (
  db: TenantDocumentAccess,
  customerId: Id<"customers">,
) =>
  db
    .byIndex<Row>("customerRequirements", "by_orgId_customerId", [
      { field: "customerId", value: customerId },
    ])
    .unique();

/** Replacements followed from the document the requirements came from. */
const MAX_VERSIONS = 20;

/** The current version of a replaced document; null when it has none. */
async function currentVersion(
  db: TenantDocumentAccess,
  source: Doc<"customerDocuments">,
) {
  const seen = new Set([source._id]);
  let next = source.supersededById;
  while (next && !seen.has(next) && seen.size <= MAX_VERSIONS) {
    seen.add(next);
    const version = await db.get<Doc<"customerDocuments">>(
      "customerDocuments",
      next,
    );
    if (version?.state === "CURRENT") return version;
    // One removed since still names the version that replaced it.
    next = version?.supersededById;
  }
  return null;
}

const FIELDS = Object.keys(
  requirementFields,
) as (keyof typeof requirementFields)[];
/** Finished uploading and not removed. */
const onFile = ({ state }: Doc<"customerDocuments">) =>
  state === "CURRENT" || state === "SUPERSEDED";

/** The lines themselves, without who set them or where they came from. */
function workView(row: Row) {
  const view: Record<string, unknown> = {};
  for (const field of FIELDS)
    if (row[field] !== undefined) view[field] = row[field];
  return {
    ...(view as Pick<Row, keyof typeof requirementFields>),
    rules: row.rules.map(({ text, appliesTo }) => ({ text, appliesTo })),
  };
}

export const getCustomerRequirements = queryWithOrg({
  ...readCustomerRecords,
  args: customerReadArgs,
  returns: v.union(
    v.null(),
    v.object({
      ...requirementFields,
      rules: v.array(
        v.object({
          ...requirementRule.fields,
          setBy: v.union(v.string(), v.null()),
          setAt: v.number(),
        }),
      ),
      version: v.number(),
      updatedAt: v.number(),
      updatedBy: v.union(v.string(), v.null()),
      /** The document they came from, unless removed, and its current version. */
      source: v.optional(
        v.object({
          documentId: v.id("customerDocuments"),
          title: v.string(),
          revision: v.optional(v.string()),
          replacement: v.optional(
            v.object({
              documentId: v.id("customerDocuments"),
              title: v.string(),
              revision: v.optional(v.string()),
            }),
          ),
        }),
      ),
    }),
  ),
  handler: async (ctx, { customerId }) => {
    const row = await requirementsOf(
      ctx.tenantDb,
      customerId as Id<"customers">,
    );
    if (!row) return null;
    const nameOf = memberNames(ctx);
    const linked = row.sourceDocumentId
      ? await ctx.tenantDb.get<Doc<"customerDocuments">>(
          "customerDocuments",
          row.sourceDocumentId,
        )
      : null;
    const source = linked && onFile(linked) ? linked : null;
    const replacement = source && (await currentVersion(ctx.tenantDb, source));
    const about = (doc: Doc<"customerDocuments">) => ({
      documentId: doc._id,
      title: doc.title,
      ...(doc.revision === undefined ? {} : { revision: doc.revision }),
    });
    const view = workView(row);
    return {
      ...view,
      rules: await Promise.all(
        row.rules.map(async ({ text, appliesTo, setByUserId, setAt }) => ({
          text,
          appliesTo,
          setBy: await nameOf(setByUserId),
          setAt,
        })),
      ),
      version: row.version,
      updatedAt: row.updatedAt,
      updatedBy: await nameOf(row.updatedByUserId),
      ...(source
        ? {
            source: {
              ...about(source),
              ...(replacement ? { replacement: about(replacement) } : {}),
            },
          }
        : {}),
    };
  },
});

export const saveCustomerRequirements = mutationWithOrg({
  ...editCustomerRecords,
  args: {
    ...childWriteArgs,
    ...requirementFields,
    rules: v.array(requirementRule),
    sourceDocumentId: v.optional(v.id("customerDocuments")),
  },
  returns: childOutcome,
  handler: (ctx, args) =>
    writeCustomerChild<Row>(ctx, args, {
      table: "customerRequirements",
      operation: "customer.requirements.save",
      current: () => requirementsOf(ctx.tenantDb, args.customerId),
      fields: async (before, now) => {
        const valid = validateRequirements(args);
        if (!valid.ok) return valid;
        if (args.sourceDocumentId) {
          const source = await ctx.tenantDb.get<Doc<"customerDocuments">>(
            "customerDocuments",
            args.sourceDocumentId,
          );
          if (source?.customerId !== args.customerId || !onFile(source))
            return fail({ code: "FIELD_INVALID", field: "sourceDocumentId" });
        }
        const { rules, ...fields } = valid.value;
        // Absent fields are part of the patch, so an edit can clear them.
        const cleared = Object.fromEntries(
          FIELDS.map((field) => [field, undefined]),
        );
        return ok({
          ...cleared,
          ...fields,
          // A rule nobody changed keeps the person and day that set it.
          rules: rules.map((rule) => {
            const kept = before?.rules.find(
              (old) =>
                old.text === rule.text && old.appliesTo === rule.appliesTo,
            );
            return (
              kept ?? { ...rule, setByUserId: ctx.tenant.actor._id, setAt: now }
            );
          }),
          sourceDocumentId: args.sourceDocumentId,
        });
      },
    }),
});

/** A site as a driver or packer sees it: never its contact. */
export const workSite = v.object({
  siteId: v.id("customerSites"),
  name: v.string(),
  isDefault: v.boolean(),
  ...siteFields,
});
export const workCustomer = v.object({
  customerId: v.id("customers"),
  name: v.string(),
  requirements: v.union(workRequirements, v.null()),
  sites: v.array(workSite),
});

export function siteView(site: Doc<"customerSites">) {
  const view: Record<string, unknown> = {};
  for (const field of Object.keys(siteFields) as (keyof typeof siteFields)[])
    if (site[field] !== undefined) view[field] = site[field];
  return {
    siteId: site._id,
    name: siteName(site),
    isDefault: site.isDefault,
    ...(view as Pick<Doc<"customerSites">, keyof typeof siteFields>),
  };
}

/**
 * What someone packing or shipping for these customers must know. The caller
 * has already checked access to a record or product linked to each one, so
 * this needs no customer read: it returns the name, the lines and the sites,
 * and never a contact, tax ID or note.
 */
export async function readWorkCustomers(
  ctx: TenantFunctionContext,
  customerIds: readonly Id<"customers">[],
  { sites = false }: { readonly sites?: boolean } = {},
) {
  const found = await Promise.all(
    [...new Set(customerIds)].map(async (customerId) => {
      const [customer, row, places] = await Promise.all([
        ctx.tenantDb.get<Doc<"customers">>("customers", customerId),
        requirementsOf(ctx.tenantDb, customerId),
        sites ? activeSites(ctx.tenantDb, customerId) : [],
      ]);
      if (!customer) return null;
      return {
        customerId,
        name: customer.name,
        requirements: row ? workView(row) : null,
        sites: places.map(siteView),
      };
    }),
  );
  return found.filter((entry) => entry !== null);
}
