/**
 * What people record about a customer over time: notes, complaints (8D-light)
 * and the returnable containers one side lends the other.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  checkIdempotency,
  fingerprintArguments,
  resultIdentityDigest,
  verifiedResultIdentity,
  writeIdempotencyRecord,
} from "../lib/idempotency";
import { appendDomainAudit, removedFields } from "../lib/masterDataStore";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { writeContextOf } from "../lib/writeEnvelope";
import { normalizeCustomerName } from "../model/customers/customers";
import {
  RECORD_LIMITS,
  containerBalance,
  requiredText,
  validateComplaint,
} from "../model/customers/records";
import { fail, ok } from "../model/result";
import {
  childFailure,
  childOutcome,
  childWriteArgs,
  customerArgs,
  customerReadArgs,
  editCustomerRecords,
  memberNames,
  readCustomerRecords,
  writeCustomerChild,
} from "./childWrites";
import { customerProductRange } from "./linking";
import { complaintFields, containerOwner } from "./validators";
import { allowedCustomerWarehouses, readableProducts } from "./warehouseScope";

type Note = Doc<"customerNotes">;
type Complaint = Doc<"customerComplaints">;
type Container = Doc<"customerContainers">;
type Move = Doc<"customerContainerMoves">;
const COMPLAINTS_LISTED = 50;
/** Products offered to pick from, over the warehouses the reader sees. */
const PRODUCT_CHOICES = 100;
const PRODUCT_CHOICE_WAREHOUSES = 20;
const MOVES_LISTED = 10;
const MAX_REQUEST_ID = 200;

const invalid = (field: string) => fail({ code: "FIELD_INVALID", field });

export const addCustomerNote = mutationWithOrg({
  ...editCustomerRecords,
  args: { ...customerArgs, requestId: v.string(), text: v.string() },
  returns: childOutcome,
  handler: (ctx, args) =>
    writeCustomerChild<Note>(
      ctx,
      { ...args, expectedVersion: 0 },
      {
        table: "customerNotes",
        operation: "customer.note.add",
        fields: async () => {
          const text = requiredText(args.text, RECORD_LIMITS.note);
          return text ? ok({ text }) : invalid("text");
        },
      },
    ),
});

/**
 * A note written by mistake, or on the wrong customer. The row is gone
 * afterwards, so the receipt alone answers a repeated request.
 */
export const removeCustomerNote = mutationWithOrg({
  ...editCustomerRecords,
  args: {
    ...customerArgs,
    requestId: v.string(),
    noteId: v.id("customerNotes"),
  },
  returns: childOutcome,
  handler: async (ctx, args) => {
    if (!args.requestId.trim() || args.requestId.length > MAX_REQUEST_ID)
      return childFailure({ code: "REQUEST_ID_INVALID", field: "requestId" });
    const context = writeContextOf(ctx, {
      table: "customerNotes",
      operation: "customer.note.remove",
      requestId: args.requestId,
    });
    const fingerprint = await fingerprintArguments(args);
    if (!fingerprint.ok) return childFailure({ code: fingerprint.error.code });
    const request = { ...context, requestHash: fingerprint.value };
    const decision = await checkIdempotency(request);
    if (!decision.ok) return childFailure({ code: decision.error.code });
    if (decision.value.kind === "REPLAY") {
      const removed = await verifiedResultIdentity(
        decision.value.record,
        context.table,
      );
      return removed
        ? { ok: true as const, documentId: removed, replayed: true }
        : childFailure({ code: "REPLAY_RESULT_UNVERIFIABLE" });
    }
    const [customer, note] = await Promise.all([
      ctx.tenantDb.get<Doc<"customers">>("customers", args.customerId),
      ctx.tenantDb.get<Note>("customerNotes", args.noteId),
    ]);
    if (!customer) return childFailure({ code: "NOT_FOUND" });
    if (customer.status === "ARCHIVED")
      return childFailure({ code: "CUSTOMER_ARCHIVED" });
    if (note?.customerId !== args.customerId)
      return childFailure({ code: "NOT_FOUND" });
    await ctx.tenantDb.delete("customerNotes", note._id);
    await appendDomainAudit(context, {
      entityTable: "customerNotes",
      entityId: note._id,
      changes: removedFields({ customerId: note.customerId }),
    });
    await writeIdempotencyRecord({
      ...request,
      resultRef: note._id,
      resultHash: await resultIdentityDigest(context.table, note._id),
    });
    return { ok: true as const, documentId: note._id, replayed: false };
  },
});

export const listCustomerComplaints = queryWithOrg({
  ...readCustomerRecords,
  args: customerReadArgs,
  returns: v.array(
    v.object({
      complaintId: v.id("customerComplaints"),
      ...complaintFields,
      jobs: v.array(v.string()),
      products: v.array(
        v.object({
          productId: v.id("finishedGoodsProducts"),
          /** Absent when its warehouse is outside the reader's access. */
          name: v.optional(v.string()),
        }),
      ),
      version: v.number(),
      updatedAt: v.number(),
      updatedBy: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { customerId }) => {
    const nameOf = memberNames(ctx);
    const productOf = readableProducts(ctx);
    const rows = await ctx.tenantDb
      .byIndex<Complaint>(
        "customerComplaints",
        "by_orgId_customerId_receivedOn",
        [{ field: "customerId", value: customerId }],
      )
      .take(COMPLAINTS_LISTED, "desc");
    return Promise.all(
      rows.map(async (row) => {
        const fields = Object.fromEntries(
          Object.keys(complaintFields).flatMap((field) => {
            const value = row[field as keyof typeof complaintFields];
            return value === undefined ? [] : [[field, value]];
          }),
        ) as Pick<Complaint, keyof typeof complaintFields>;
        return {
          complaintId: row._id,
          ...fields,
          jobs: row.jobs,
          products: await Promise.all(
            row.productIds.map(async (productId) => {
              const product = await productOf(productId);
              return { productId, ...(product ? { name: product.name } : {}) };
            }),
          ),
          version: row.version,
          updatedAt: row.updatedAt,
          updatedBy: await nameOf(row.updatedByUserId),
        };
      }),
    );
  },
});

/** The customer's products to link a document or a complaint to. */
export const listCustomerProductChoices = queryWithOrg({
  ...readCustomerRecords,
  args: customerReadArgs,
  returns: v.object({
    products: v.array(
      v.object({
        productId: v.id("finishedGoodsProducts"),
        name: v.string(),
        sku: v.string(),
      }),
    ),
    complete: v.boolean(),
  }),
  handler: async (ctx, { customerId }) => {
    const allowed = await allowedCustomerWarehouses(ctx);
    if (!allowed.hasWarehouseRead) return { products: [], complete: true };
    const { warehouses } = allowed;
    const products = [];
    let complete =
      allowed.complete && warehouses.length <= PRODUCT_CHOICE_WAREHOUSES;
    // One after another, so the limit holds across all of them.
    for (const warehouse of warehouses.slice(0, PRODUCT_CHOICE_WAREHOUSES)) {
      const { rows, truncated } = await customerProductRange(
        ctx,
        customerId as Id<"customers">,
        warehouse._id,
      ).upTo(PRODUCT_CHOICES - products.length);
      for (const { _id, name, sku } of rows)
        products.push({ productId: _id, name, sku });
      if (truncated) {
        complete = false;
        break;
      }
    }
    return { products, complete };
  },
});

export const saveCustomerComplaint = mutationWithOrg({
  ...editCustomerRecords,
  args: {
    ...childWriteArgs,
    complaintId: v.optional(v.id("customerComplaints")),
    ...complaintFields,
    jobs: v.array(v.string()),
    productIds: v.array(v.id("finishedGoodsProducts")),
  },
  returns: childOutcome,
  handler: (ctx, args) =>
    writeCustomerChild<Complaint>(ctx, args, {
      table: "customerComplaints",
      operation: "customer.complaint.save",
      documentId: args.complaintId,
      fields: async (before) => {
        const valid = validateComplaint(args);
        if (!valid.ok) return valid;
        const jobs = [
          ...new Set(args.jobs.map((job) => job.trim()).filter(Boolean)),
        ];
        if (
          jobs.length > RECORD_LIMITS.complaintJobs ||
          jobs.some((job) => job.length > RECORD_LIMITS.title)
        )
          return invalid("jobs");
        const productIds = [...new Set(args.productIds)];
        if (productIds.length > RECORD_LIMITS.complaintProducts)
          return invalid("productIds");
        const productOf = readableProducts(ctx);
        const toCheck = productIds.filter(
          // One already on the complaint stays, whoever edits it now.
          (productId) => !before?.productIds.includes(productId),
        );
        const checked = await Promise.all(toCheck.map(productOf));
        if (checked.some((product) => product?.customerId !== args.customerId))
          return invalid("productIds");
        return ok({
          ...Object.fromEntries(
            Object.keys(complaintFields).map((field) => [field, undefined]),
          ),
          ...valid.value,
          jobs,
          productIds,
        });
      },
    }),
});

const activeContainers = (
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
) =>
  ctx.tenantDb
    .byIndex<Container>("customerContainers", "by_orgId_customerId_status", [
      { field: "customerId", value: customerId },
      { field: "status", value: "ACTIVE" },
    ])
    .take(RECORD_LIMITS.containers);

export const listCustomerContainers = queryWithOrg({
  ...readCustomerRecords,
  args: customerReadArgs,
  returns: v.array(
    v.object({
      containerId: v.id("customerContainers"),
      name: v.string(),
      owner: containerOwner,
      balance: v.number(),
      version: v.number(),
      moves: v.array(
        v.object({
          moveId: v.id("customerContainerMoves"),
          direction: v.union(v.literal("IN"), v.literal("OUT")),
          quantity: v.number(),
          balanceAfter: v.number(),
          reference: v.optional(v.string()),
          createdAt: v.number(),
          createdBy: v.union(v.string(), v.null()),
        }),
      ),
    }),
  ),
  handler: async (ctx, { customerId }) => {
    const nameOf = memberNames(ctx);
    const rows = await activeContainers(ctx, customerId as Id<"customers">);
    return Promise.all(
      rows.map(async (row) => {
        const moves = await ctx.tenantDb
          .byIndex<Move>(
            "customerContainerMoves",
            "by_orgId_containerId_createdAt",
            [{ field: "containerId", value: row._id }],
          )
          .take(MOVES_LISTED, "desc");
        return {
          containerId: row._id,
          name: row.name,
          owner: row.owner,
          balance: row.balance,
          version: row.version,
          moves: await Promise.all(
            moves.map(async (move) => ({
              moveId: move._id,
              direction: move.direction,
              quantity: move.quantity,
              balanceAfter: move.balanceAfter,
              ...(move.reference ? { reference: move.reference } : {}),
              createdAt: move.createdAt,
              createdBy: await nameOf(move.createdByUserId),
            })),
          ),
        };
      }),
    );
  },
});

/** Add a container type, or rename one. Its owner is fixed once it exists. */
export const saveCustomerContainer = mutationWithOrg({
  ...editCustomerRecords,
  args: {
    ...childWriteArgs,
    containerId: v.optional(v.id("customerContainers")),
    name: v.string(),
    owner: containerOwner,
  },
  returns: childOutcome,
  handler: (ctx, args) =>
    writeCustomerChild<Container>(ctx, args, {
      table: "customerContainers",
      operation: "customer.container.save",
      documentId: args.containerId,
      uniqueness: ({ normalizedName, owner }) => [
        {
          field: "name",
          index: "by_orgId_customerId_owner_normalizedName",
          equality: [
            { field: "customerId", value: args.customerId },
            { field: "owner", value: owner },
            { field: "normalizedName", value: normalizedName },
          ],
        },
      ],
      fields: async (before) => {
        if (before?.status === "ARCHIVED") return fail({ code: "NOT_FOUND" });
        const name = requiredText(args.name, RECORD_LIMITS.containerName);
        if (!name) return invalid("name");
        if (before && before.owner !== args.owner) return invalid("owner");
        if (
          !before &&
          (await activeContainers(ctx, args.customerId)).length >=
            RECORD_LIMITS.containers
        )
          return fail({ code: "TOO_MANY_CONTAINERS" });
        return ok({
          name,
          normalizedName: normalizeCustomerName(name),
          owner: args.owner,
          ...(before ? {} : { balance: 0 }),
          status: "ACTIVE",
        });
      },
    }),
});

/**
 * Containers that came in or went out. For the customer's own containers the
 * balance is what we hold; for ours it is what they hold.
 */
export const moveCustomerContainer = mutationWithOrg({
  ...editCustomerRecords,
  args: {
    ...childWriteArgs,
    containerId: v.id("customerContainers"),
    direction: v.union(v.literal("IN"), v.literal("OUT")),
    quantity: v.number(),
    reference: v.optional(v.string()),
  },
  returns: childOutcome,
  handler: (ctx, args) => {
    let balance = 0;
    const reference = args.reference?.trim() || undefined;
    return writeCustomerChild<Container>(ctx, args, {
      table: "customerContainers",
      operation: "customer.container.move",
      documentId: args.containerId,
      fields: async (before) => {
        if (before?.status !== "ACTIVE") return fail({ code: "NOT_FOUND" });
        if (reference && reference.length > RECORD_LIMITS.title)
          return invalid("reference");
        // Theirs coming in, or ours going out, raises the balance.
        const raises =
          (before.owner === "CUSTOMER") === (args.direction === "IN");
        const next = containerBalance(
          before.balance,
          args.quantity,
          raises ? "IN" : "OUT",
        );
        if (next === null) return invalid("quantity");
        balance = next;
        return ok({ balance });
      },
      after: async (containerId, now) => {
        await ctx.tenantDb.insert("customerContainerMoves", {
          customerId: args.customerId,
          containerId: containerId as Id<"customerContainers">,
          direction: args.direction,
          quantity: args.quantity,
          balanceAfter: balance,
          ...(reference ? { reference } : {}),
          createdAt: now,
          createdByUserId: ctx.tenant.actor._id,
        });
      },
    });
  },
});

/** Its movements stay; only an empty balance can be removed. */
export const removeCustomerContainer = mutationWithOrg({
  ...editCustomerRecords,
  args: { ...childWriteArgs, containerId: v.id("customerContainers") },
  returns: childOutcome,
  handler: (ctx, args) =>
    writeCustomerChild<Container>(ctx, args, {
      table: "customerContainers",
      operation: "customer.container.remove",
      documentId: args.containerId,
      fields: async (before) => {
        if (before?.status !== "ACTIVE") return fail({ code: "NOT_FOUND" });
        if (before.balance) return fail({ code: "CONTAINER_NOT_EMPTY" });
        return ok({
          status: "ARCHIVED",
          // Frees the name for a new container type.
          normalizedName: `${before.normalizedName}#${args.containerId}`,
        });
      },
    }),
});
