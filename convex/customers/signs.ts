/**
 * Which company a customer belongs to and which colour its round sticker has.
 * Two active customers of one company never share a colour; a taken colour is
 * only given by swapping the two in one command.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  createMasterDataRow,
  normalizeDisplayName,
  normalizeField,
  replayTenantWriteIfPresent,
  updateMasterDataRow,
} from "../lib/masterDataStore";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { writeContextOf } from "../lib/writeEnvelope";
import { NAVIGATION_PERMISSION } from "../model/authorization/navigationPermissions";
import {
  isSignColour,
  MAX_COMPANIES,
  MAX_COMPANY_CODE_LENGTH,
  MAX_COMPANY_NAME_LENGTH,
} from "../model/customers/signs";
import { customerFloor } from "./validators";
import { changeCustomer } from "./writes";

type Customer = Doc<"customers">;
type Company = Doc<"customerCompanies">;

/** Far more than a factory has; `moreCustomers` says when it was not enough. */
const MAX_LISTED_CUSTOMERS = 500;
/** One page, far above the fifteen colours a company can give. */
const MAX_PER_COMPANY = 100;
const BY_SIGN = "by_orgId_companyId_signColour";

const signedCustomer = v.object({
  customerId: v.id("customers"),
  name: v.string(),
  version: v.number(),
  colour: v.optional(v.number()),
  /** What the floor does for this customer although not for everybody. */
  floor: v.optional(customerFloor),
});

const row = ({ _id, name, version, signColour, floor }: Customer) => ({
  customerId: _id,
  name,
  version,
  ...(signColour === undefined ? {} : { colour: signColour }),
  ...(floor === undefined ? {} : { floor }),
});

function listCompanies(ctx: Pick<TenantFunctionContext, "tenantDb">) {
  return ctx.tenantDb
    .byIndex<Company>("customerCompanies", "by_orgId_code")
    .take(MAX_COMPANIES);
}

export const companies = queryWithOrg({
  permissionCode: NAVIGATION_PERMISSION.customers,
  target: { table: "customerCompanies" },
  args: {},
  returns: v.object({
    companies: v.array(
      v.object({
        companyId: v.id("customerCompanies"),
        code: v.string(),
        name: v.string(),
        colour: v.number(),
        version: v.number(),
        customers: v.array(signedCustomer),
      }),
    ),
    /** Active customers of no company yet. */
    others: v.array(signedCustomer),
    moreCustomers: v.boolean(),
  }),
  handler: async (ctx) => {
    const found = [...(await listCompanies(ctx))].sort(
      (a, b) => a.order - b.order,
    );
    // Those waiting for a colour come from this list too: it holds active
    // customers only, so archived ones can never push one out.
    const active = await ctx.tenantDb
      .byIndex<Customer>("customers", "by_orgId_status_normalizedName", [
        { field: "status", value: "ACTIVE" },
      ])
      .upTo(MAX_LISTED_CUSTOMERS);
    const groups = await Promise.all(
      found.map(async (company) => {
        // Archiving frees the colour, so every coloured row is active.
        const coloured = await ctx.tenantDb
          .byIndex<Customer>(
            "customers",
            BY_SIGN,
            [{ field: "companyId", value: company._id }],
            { field: "signColour", lower: { value: 1, inclusive: true } },
          )
          .take(MAX_PER_COMPANY);
        const without = active.rows.filter(
          (customer) =>
            customer.companyId === company._id &&
            customer.signColour === undefined,
        );
        return {
          companyId: company._id,
          code: company.code,
          name: company.name,
          colour: company.colour,
          version: company.version,
          customers: [...coloured, ...without].map(row),
        };
      }),
    );
    return {
      companies: groups,
      others: active.rows
        .filter((customer) => customer.companyId === undefined)
        .map(row),
      /** Some are not listed, here or among a company's waiting ones. */
      moreCustomers: active.truncated,
    };
  },
});

const manage = { permissionCode: NAVIGATION_PERMISSION.customerManage };

export const saveCompany = mutationWithOrg({
  ...manage,
  target: { table: "customerCompanies" },
  args: {
    requestId: v.string(),
    companyId: v.optional(v.id("customerCompanies")),
    expectedVersion: v.optional(v.number()),
    code: v.string(),
    name: v.string(),
    colour: v.number(),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      documentId: v.string(),
      replayed: v.boolean(),
    }),
    v.object({
      ok: v.literal(false),
      code: v.string(),
      field: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const refuse = (code: string, field?: string) => ({
      ok: false as const,
      code,
      ...(field === undefined ? {} : { field }),
    });
    const context = writeContextOf(ctx, {
      table: "customerCompanies",
      operation: "customer.company.save",
      requestId: args.requestId,
    });
    const replay = await replayTenantWriteIfPresent({
      ...context,
      fingerprint: args,
    });
    if (!replay.ok) return refuse(replay.error.code);
    if (replay.value)
      return {
        ok: true as const,
        documentId: replay.value.documentId,
        replayed: true,
      };

    const code = normalizeField("code", args.code, {
      caseFolding: "UPPERCASE",
      maxLength: MAX_COMPANY_CODE_LENGTH,
    });
    if (!code.ok) return refuse(code.error.code, "code");
    const name = normalizeDisplayName("name", args.name);
    if (!name.ok || name.value.length > MAX_COMPANY_NAME_LENGTH)
      return refuse("FIELD_INVALID", "name");
    if (!isSignColour(args.colour)) return refuse("FIELD_INVALID", "colour");

    const uniqueness = [
      {
        field: "code",
        index: "by_orgId_code",
        equality: [{ field: "code", value: code.value }],
      },
    ];
    const fields = {
      code: code.value,
      name: name.value,
      colour: args.colour,
      updatedAt: context.now,
      updatedByUserId: context.actorUserId,
    };
    const existing = await listCompanies(ctx);
    let write;
    if (args.companyId === undefined) {
      if (existing.length >= MAX_COMPANIES) return refuse("COMPANY_LIMIT");
      write = await createMasterDataRow({
        ...context,
        fingerprint: args,
        uniqueness,
        document: {
          ...fields,
          order: Math.max(0, ...existing.map((company) => company.order)) + 1,
          version: 1,
          createdAt: context.now,
          createdByUserId: context.actorUserId,
        },
      });
    } else {
      const company = existing.find((item) => item._id === args.companyId);
      if (!company) return refuse("NOT_FOUND");
      if (company.version !== args.expectedVersion)
        return refuse("VERSION_CONFLICT");
      write = await updateMasterDataRow({
        ...context,
        documentId: company._id,
        fingerprint: args,
        uniqueness,
        patch: { ...fields, version: company.version + 1 },
      });
    }
    if (!write.ok)
      return refuse(
        write.error.code,
        "field" in write.error ? write.error.field : undefined,
      );
    return { ok: true as const, ...write.value };
  },
});

/**
 * Put a customer in a company with a colour, or take it off the wall (no
 * company). A colour another customer has is refused with `SIGN_TAKEN` and its
 * name; with `swapWith` naming that customer, the two swap.
 */
export const setCustomerSign = mutationWithOrg({
  ...manage,
  target: {
    table: "customers",
    id: ({ customerId }: { customerId: string }) => customerId,
  },
  args: {
    requestId: v.string(),
    customerId: v.string(),
    expectedVersion: v.number(),
    companyId: v.optional(v.id("customerCompanies")),
    colour: v.optional(v.number()),
    swapWith: v.optional(
      v.object({
        customerId: v.id("customers"),
        expectedVersion: v.number(),
      }),
    ),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      customerId: v.string(),
      replayed: v.boolean(),
    }),
    v.object({
      ok: v.literal(false),
      code: v.string(),
      field: v.optional(v.string()),
      name: v.optional(v.string()),
    }),
  ),
  handler: (ctx, args) =>
    changeCustomer(ctx, args, "customer.sign", async (customer, now) => {
      const { companyId, colour, swapWith } = args;
      const refuse = (code: string, name?: string) => ({
        ok: false as const,
        error: { code, ...(name === undefined ? {} : { name }) },
      });
      if (companyId === undefined) {
        if (colour !== undefined || swapWith !== undefined)
          return refuse("SIGN_INVALID");
        return {
          ok: true as const,
          value: { companyId: undefined, signColour: undefined },
        };
      }
      if (colour === undefined || !isSignColour(colour))
        return refuse("SIGN_INVALID");
      const company = await ctx.tenantDb.get<Company>(
        "customerCompanies",
        companyId,
      );
      if (!company) return refuse("COMPANY_NOT_FOUND");
      const value = { companyId: company._id, signColour: colour };

      const holder = await ctx.tenantDb
        .byIndex<Customer>("customers", BY_SIGN, [
          { field: "companyId", value: company._id },
          { field: "signColour", value: colour },
        ])
        .first();
      // Free, or already this customer's. A swap expects somebody to be there.
      if (!holder || holder._id === customer._id)
        return swapWith
          ? refuse("VERSION_CONFLICT")
          : { ok: true as const, value };
      if (holder._id !== swapWith?.customerId)
        return refuse("SIGN_TAKEN", holder.name);
      if (holder.version !== swapWith.expectedVersion)
        return refuse("VERSION_CONFLICT");

      // The other one gets the colour this customer had in the same company,
      // or none when this customer is new to it.
      const freed: Id<"customers"> = holder._id;
      const moved = await updateMasterDataRow({
        ...writeContextOf(ctx, {
          table: "customers",
          operation: "customer.sign.swap",
          requestId: args.requestId,
        }),
        now,
        documentId: freed,
        fingerprint: args,
        uniqueness: [],
        patch: {
          signColour:
            customer.companyId === company._id
              ? customer.signColour
              : undefined,
          version: holder.version + 1,
          updatedAt: now,
          updatedByUserId: ctx.tenant.actor._id,
        },
      });
      return moved.ok ? { ok: true as const, value } : refuse(moved.error.code);
    }),
});
