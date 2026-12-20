import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { paginatedOrderedScan } from "../lib/cataloguePagination";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { TENANT_INDEX_MAX_PAGE_SIZE } from "../lib/tenantDb";
import { queryWithOrg } from "../lib/tenantFunctions";
import { NAVIGATION_PERMISSION } from "../model/authorization/navigationPermissions";
import {
  customerTextMatches,
  isValidThaiTaxIdChecksum,
  normalizeCustomerName,
  normalizeTaxId,
} from "../model/customers/customers";
import {
  activeConditions,
  customerMatchesFilters,
  filtersRefusal,
} from "../model/customers/customerFilters";
import { customerCatalogueGeneration } from "./catalogueGeneration";
import { nextCustomerCode } from "./customerCodes";
import {
  customerDetailFields,
  customerFilters,
  customerRowDetail,
  customerStatus,
  customerSummary,
} from "./validators";

/** One page's worth: the largest list page size. */
const MAX_ROW_DETAILS = 100;

const readCustomers = {
  permissionCode: NAVIGATION_PERMISSION.customers,
  target: { table: "customers" },
} as const;

function customerDetail({
  codeSequenceKey: _codeSequenceKey,
  aliasSearchText: _aliasSearchText,
  nameStem: _nameStem,
  legalNameThStem: _legalNameThStem,
  legalNameEnStem: _legalNameEnStem,
  ...row
}: Doc<"customers">) {
  return { ...row, customerId: row._id };
}

const pageValidator = v.object({
  status: v.union(
    v.literal("ready"),
    v.literal("scanning"),
    v.literal("reset"),
  ),
  page: v.array(customerSummary),
  isDone: v.boolean(),
  continueCursor: v.string(),
  scanCursor: v.optional(v.string()),
  scanned: v.number(),
});

export const viewer = queryWithOrg({
  ...readCustomers,
  args: {},
  returns: v.object({ canManage: v.boolean() }),
  handler: async (ctx) => {
    const grants = await grantedPermissionsAmong(ctx, [
      NAVIGATION_PERMISSION.customerManage,
    ]);
    return { canManage: grants.includes(NAVIGATION_PERMISSION.customerManage) };
  },
});

export const listCustomersPage = queryWithOrg({
  ...readCustomers,
  args: {
    status: v.optional(customerStatus),
    search: v.optional(v.string()),
    /** Advanced filters, answered across every customer, not just one page. */
    filters: v.optional(customerFilters),
    pageSize: v.number(),
    cursor: v.optional(v.string()),
    scanCursor: v.optional(v.string()),
  },
  returns: pageValidator,
  handler: async (ctx, args) => {
    const { status, cursor, scanCursor, pageSize } = args;
    const needle = normalizeCustomerName(args.search ?? "");
    const candidateTaxId = normalizeTaxId(args.search ?? "");
    const canManage =
      candidateTaxId !== null ||
      args.filters?.conditions.some(({ field }) => field === "taxId")
        ? (
            await grantedPermissionsAmong(ctx, [
              NAVIGATION_PERMISSION.customerManage,
            ])
          ).includes(NAVIGATION_PERMISSION.customerManage)
        : false;
    // Tax details belong to customer administration, so only a manager can
    // filter on them or find a customer by an exact tax ID.
    if (filtersRefusal(args.filters, canManage) !== null)
      return {
        status: "reset" as const,
        page: [],
        isDone: false,
        continueCursor: "",
        scanned: 0,
      };
    const exactTaxId =
      candidateTaxId !== null && canManage ? candidateTaxId : null;
    const filters = activeConditions(args.filters).length
      ? {
          match: args.filters?.match ?? "all",
          conditions: activeConditions(args.filters),
        }
      : undefined;
    const narrowed = Boolean(needle) || filters !== undefined;
    const result = await paginatedOrderedScan(ctx, {
      scope: { entity: "customers", status, needle, exactTaxId, filters },
      pageSize,
      confirmNextMatch: narrowed,
      cursor,
      scanCursor,
      generation: () => customerCatalogueGeneration(ctx.tenantDb),
      read: ({ raw, end }) =>
        ctx.tenantDb
          .byIndex<Doc<"customers">>(
            "customers",
            status
              ? "by_orgId_status_normalizedName"
              : "by_orgId_normalizedName",
            status ? [{ field: "status", value: status }] : [],
          )
          .page({
            // A filtered search keeps only matching IDs, so it reads the
            // largest bounded chunk the tenant index allows: fewer sequential
            // calls through long unmatched stretches. An unfiltered page reads
            // exactly the rows it shows.
            limit: narrowed ? TENANT_INDEX_MAX_PAGE_SIZE : pageSize,
            ...(raw ? { cursor: raw } : {}),
            ...(end ? { endCursor: end } : {}),
          }),
      get: (id) => ctx.tenantDb.get<Doc<"customers">>("customers", id),
      matches: (row) =>
        (!status || row.status === status) &&
        (!needle ||
          customerTextMatches(row, needle) ||
          (exactTaxId !== null && row.taxId === exactTaxId)) &&
        customerMatchesFilters(row, filters),
    });
    return {
      ...result,
      page: result.page.map(({ _id, code, name, status, deliveryAddress }) => ({
        customerId: _id,
        code,
        name,
        status,
        ...(deliveryAddress?.province === undefined
          ? {}
          : { province: deliveryAddress.province }),
      })),
    };
  },
});

/**
 * Tags, contact, address and notes for the customers on one list page: the
 * bookmarked columns and opened rows. Tax details only for managers, as in
 * getCustomer.
 */
export const listCustomerRowDetails = queryWithOrg({
  ...readCustomers,
  args: { customerIds: v.array(v.id("customers")) },
  returns: v.object({
    canManage: v.boolean(),
    rows: v.array(customerRowDetail),
  }),
  handler: async (ctx, { customerIds }) => {
    const ids = [...new Set(customerIds)];
    if (ids.length > MAX_ROW_DETAILS) throw new Error("TOO_MANY_CUSTOMERS");
    const canManage = (
      await grantedPermissionsAmong(ctx, [NAVIGATION_PERMISSION.customerManage])
    ).includes(NAVIGATION_PERMISSION.customerManage);
    const rows = await Promise.all(
      ids.map((id) => ctx.tenantDb.get<Doc<"customers">>("customers", id)),
    );
    return {
      canManage,
      rows: rows.flatMap((row) =>
        row === null
          ? []
          : [
              {
                customerId: row._id,
                version: row.version,
                tagIds: row.tagIds ?? [],
                ...(row.contact === undefined ? {} : { contact: row.contact }),
                ...(row.deliveryAddress === undefined
                  ? {}
                  : { deliveryAddress: row.deliveryAddress }),
                ...(row.notes === undefined ? {} : { notes: row.notes }),
                ...(canManage && row.taxId !== undefined
                  ? { taxId: row.taxId }
                  : {}),
                ...(canManage && row.establishment !== undefined
                  ? { establishment: row.establishment }
                  : {}),
              },
            ],
      ),
    };
  },
});

export const getCustomer = queryWithOrg({
  ...readCustomers,
  args: { customerId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      ...customerDetailFields,
      taxIdChecksumValid: v.optional(v.boolean()),
    }),
  ),
  handler: async (ctx, { customerId }) => {
    const row = await ctx.tenantDb.get<Doc<"customers">>(
      "customers",
      customerId,
    );
    if (!row) return null;
    // Tax details belong to customer administration: read-only members get
    // the record without them (workspace contract, permission matrix).
    const grants = await grantedPermissionsAmong(ctx, [
      NAVIGATION_PERMISSION.customerManage,
    ]);
    if (!grants.includes(NAVIGATION_PERMISSION.customerManage)) {
      const { taxId: _taxId, ...visible } = customerDetail(row);
      return visible;
    }
    return {
      ...customerDetail(row),
      ...(row.taxId === undefined
        ? {}
        : { taxIdChecksumValid: isValidThaiTaxIdChecksum(row.taxId) }),
    };
  },
});

export const findSimilarCustomers = queryWithOrg({
  ...readCustomers,
  args: { name: v.string(), excludeCustomerId: v.optional(v.string()) },
  returns: v.array(
    v.object({
      customerId: v.id("customers"),
      code: v.string(),
      name: v.string(),
      status: customerStatus,
    }),
  ),
  handler: async (ctx, { name, excludeCustomerId }) => {
    const normalizedName = normalizeCustomerName(name);
    if (!normalizedName) return [];
    // Name-prefix matches are contiguous after the lower bound. One extra row
    // leaves room for the optional self-exclusion.
    const rows = await ctx.tenantDb
      .byIndex<Doc<"customers">>("customers", "by_orgId_normalizedName", [], {
        field: "normalizedName",
        lower: { value: normalizedName, inclusive: true },
      })
      .take(excludeCustomerId ? 6 : 5);
    return rows
      .filter(
        (row) =>
          row._id !== excludeCustomerId &&
          row.normalizedName.startsWith(normalizedName),
      )
      .slice(0, 5)
      .map(({ _id, code, name, status }) => ({
        customerId: _id,
        code,
        name,
        status,
      }));
  },
});

export const suggestCustomerCode = queryWithOrg({
  ...readCustomers,
  args: {},
  returns: v.string(),
  handler: (ctx) => nextCustomerCode(ctx.tenantDb),
});
