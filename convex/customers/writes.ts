import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  CODE_FIELD,
  createMasterDataRow,
  normalizeField,
  replayTenantWriteIfPresent,
  updateMasterDataRow,
  type MasterDataError,
  type MasterDataOutcome,
} from "../lib/masterDataStore";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { writeContextOf } from "../lib/writeEnvelope";
import { NAVIGATION_PERMISSION } from "../model/authorization/navigationPermissions";
import { CODE } from "../model/authorization/featureRegistry";
import { MAX_TAGS_PER_CUSTOMER } from "../model/customers/customerFilters";
import {
  customerStemFields,
  validateCustomerFields,
} from "../model/customers/customers";
import type { Result } from "../model/result";
import { bumpCustomerCatalogueGeneration } from "./catalogueGeneration";
import { customerCodeSequenceKey, nextCustomerCode } from "./customerCodes";
import { same, syncPlacesFromProfile } from "./places";
import { editableCustomerFields } from "./validators";

const requestArgs = { requestId: v.string() };
const changeArgs = {
  ...requestArgs,
  customerId: v.string(),
  expectedVersion: v.number(),
};

const writeOutcome = v.union(
  v.object({
    ok: v.literal(true),
    customerId: v.string(),
    replayed: v.boolean(),
  }),
  v.object({
    ok: v.literal(false),
    code: v.string(),
    field: v.optional(v.string()),
  }),
);

const failure = (code: string, field?: string, name?: string) => ({
  ok: false as const,
  code,
  ...(field === undefined ? {} : { field }),
  ...(name === undefined ? {} : { name }),
});
const success = ({ documentId, replayed }: MasterDataOutcome) => ({
  ok: true as const,
  customerId: documentId,
  replayed,
});
async function finishWrite(
  ctx: TenantFunctionContext,
  write: Result<MasterDataOutcome, MasterDataError>,
  affectsCatalogue: boolean,
  places: { deliveryAddress: boolean; contact: boolean } | null,
  now: number,
) {
  if (!write.ok)
    return failure(
      write.error.code,
      "field" in write.error ? write.error.field : undefined,
    );
  if (affectsCatalogue && !write.value.replayed)
    await bumpCustomerCatalogueGeneration(ctx.tenantDb);
  if ((places?.deliveryAddress || places?.contact) && !write.value.replayed)
    await syncPlacesFromProfile(
      ctx,
      write.value.documentId as Id<"customers">,
      places,
      now,
    );
  return success(write.value);
}

/* Each button checks its own cell (E1.2). */
const createCustomers = {
  permissionCode: CODE.customers.create,
  returns: writeOutcome,
};
const manageCustomers = {
  permissionCode: NAVIGATION_PERMISSION.customerManage,
  returns: writeOutcome,
};
/** Archive and Restore (Q2), behind the `customers.archive` rollout. */
const archiveCustomers = {
  permissionCode: CODE.customers.delete,
  returns: writeOutcome,
};
const targetCustomer = {
  table: "customers",
  id: ({ customerId }: { customerId: string }) => customerId,
} as const;
// Only changes to ordering or filter inputs invalidate a carried match.
const catalogueFields = [
  "status",
  "normalizedName",
  "code",
  "legalNameTh",
  "legalNameEn",
  "taxId",
] as const;
const privateAuditFields = [
  "contact",
  "deliveryAddress",
  "taxId",
  "notes",
] as const;

const writeContext = (
  ctx: TenantFunctionContext,
  operation: string,
  requestId: string,
) => ({
  ...writeContextOf(ctx, { table: "customers", operation, requestId }),
  redactedAuditFields: privateAuditFields,
});

export const createCustomer = mutationWithOrg({
  ...createCustomers,
  args: {
    ...requestArgs,
    ...editableCustomerFields,
    code: v.optional(v.string()),
  },
  target: { table: "customers" },
  handler: async (ctx, args) => {
    const context = writeContext(ctx, "customer.create", args.requestId);
    const replay = await replayTenantWriteIfPresent({
      ...context,
      fingerprint: args,
    });
    if (!replay.ok) return failure(replay.error.code);
    if (replay.value) return success(replay.value);

    const editable = validateCustomerFields(args);
    if (!editable.ok) return failure(editable.error.code, editable.error.field);

    const codeInput =
      args.code?.trim() || (await nextCustomerCode(ctx.tenantDb));
    const normalizedCode = normalizeField("code", codeInput, CODE_FIELD);
    if (!normalizedCode.ok) return failure(normalizedCode.error.code, "code");
    const code = normalizedCode.value;

    return finishWrite(
      ctx,
      await createMasterDataRow({
        ...context,
        fingerprint: args,
        uniqueness: [
          {
            field: "code",
            index: "by_orgId_code",
            equality: [{ field: "code", value: code }],
          },
        ],
        document: {
          ...editable.value,
          ...customerStemFields(editable.value),
          code,
          codeSequenceKey: customerCodeSequenceKey(code),
          status: "ACTIVE",
          version: 1,
          createdAt: context.now,
          createdByUserId: context.actorUserId,
          updatedAt: context.now,
          updatedByUserId: context.actorUserId,
        },
      }),
      true,
      {
        deliveryAddress: editable.value.deliveryAddress !== undefined,
        contact: editable.value.contact !== undefined,
      },
      context.now,
    );
  },
});

type ChangeRefusal = {
  code: string;
  field?: string;
  /** Another customer the refusal is about, such as who has the colour. */
  name?: string;
};

type ExistingCustomerArgs = {
  requestId: string;
  customerId: string;
  expectedVersion: number;
};

/** One change to one saved customer: replay, version check, audit. */
export async function changeCustomer(
  ctx: TenantFunctionContext,
  args: ExistingCustomerArgs,
  operation:
    | "customer.update"
    | "customer.tags"
    | "customer.archive"
    | "customer.restore"
    | "customer.sign",
  patch: (
    row: Doc<"customers">,
    now: number,
  ) =>
    | Result<Record<string, unknown>, ChangeRefusal>
    | Promise<Result<Record<string, unknown>, ChangeRefusal>>,
) {
  const context = writeContext(ctx, operation, args.requestId);
  const replay = await replayTenantWriteIfPresent({
    ...context,
    fingerprint: args,
  });
  if (!replay.ok) return failure(replay.error.code);
  if (replay.value) return success(replay.value);

  const row = await ctx.tenantDb.get<Doc<"customers">>(
    "customers",
    args.customerId,
  );
  if (!row) return failure("NOT_FOUND");
  if (
    (operation === "customer.update" ||
      operation === "customer.tags" ||
      operation === "customer.sign") &&
    row.status === "ARCHIVED"
  )
    return failure("CUSTOMER_ARCHIVED");
  if (row.version !== args.expectedVersion) return failure("VERSION_CONFLICT");

  const changes = await patch(row, context.now);
  if (!changes.ok) {
    const { code, field, name } = changes.error;
    return failure(code, field, name);
  }
  const affectsCatalogue = catalogueFields.some(
    (field) =>
      Object.hasOwn(changes.value, field) &&
      changes.value[field] !== row[field],
  );

  const changed = (field: "deliveryAddress" | "contact") =>
    !same(row[field], changes.value[field] as object | undefined);
  const placeChanges =
    operation === "customer.update"
      ? {
          deliveryAddress: changed("deliveryAddress"),
          contact: changed("contact"),
        }
      : null;

  return finishWrite(
    ctx,
    await updateMasterDataRow({
      ...context,
      documentId: row._id,
      fingerprint: args,
      uniqueness: [],
      patch: {
        ...changes.value,
        updatedAt: context.now,
        updatedByUserId: context.actorUserId,
        version: row.version + 1,
      },
    }),
    affectsCatalogue,
    placeChanges,
    context.now,
  );
}

export const updateCustomer = mutationWithOrg({
  ...manageCustomers,
  args: { ...changeArgs, ...editableCustomerFields },
  target: targetCustomer,
  handler: (ctx, args) =>
    changeCustomer(ctx, args, "customer.update", () => {
      const validated = validateCustomerFields(args);
      if (!validated.ok) return validated;
      return {
        ok: true as const,
        value: {
          ...validated.value,
          ...customerStemFields(validated.value),
        },
      };
    }),
});

/** Replace one customer's tags; each must be one of the organization's tags. */
export const setCustomerTags = mutationWithOrg({
  ...manageCustomers,
  args: { ...changeArgs, tagIds: v.array(v.id("customerTags")) },
  target: targetCustomer,
  handler: (ctx, args) =>
    changeCustomer(ctx, args, "customer.tags", async () => {
      const tagIds = [...new Set(args.tagIds)];
      if (tagIds.length !== args.tagIds.length)
        return { ok: false, error: { code: "TAGS_INVALID", field: "tagIds" } };
      if (tagIds.length > MAX_TAGS_PER_CUSTOMER)
        return { ok: false, error: { code: "TOO_MANY_TAGS", field: "tagIds" } };
      const existing = await Promise.all(
        tagIds.map((tagId) =>
          ctx.tenantDb.get<Doc<"customerTags">>("customerTags", tagId),
        ),
      );
      if (existing.some((tag) => tag === null))
        return { ok: false, error: { code: "TAGS_INVALID", field: "tagIds" } };
      return {
        ok: true as const,
        value: { tagIds: tagIds.length ? tagIds : undefined },
      };
    }),
});

export const archiveCustomer = mutationWithOrg({
  ...archiveCustomers,
  args: changeArgs,
  target: targetCustomer,
  handler: (ctx, args) =>
    changeCustomer(ctx, args, "customer.archive", (row, now) =>
      row.status === "ARCHIVED"
        ? { ok: false, error: { code: "CUSTOMER_ALREADY_ARCHIVED" } }
        : {
            ok: true,
            value: {
              status: "ARCHIVED",
              // Frees the colour for another customer of the company.
              signColour: undefined,
              archivedAt: now,
              archivedByUserId: ctx.tenant.actor._id,
            },
          },
    ),
});

export const restoreCustomer = mutationWithOrg({
  ...archiveCustomers,
  args: changeArgs,
  target: targetCustomer,
  handler: (ctx, args) =>
    changeCustomer(ctx, args, "customer.restore", (row) =>
      row.status === "ACTIVE"
        ? { ok: false, error: { code: "CUSTOMER_ALREADY_ACTIVE" } }
        : {
            ok: true,
            value: {
              status: "ACTIVE",
              archivedAt: undefined,
              archivedByUserId: undefined,
            },
          },
    ),
});
