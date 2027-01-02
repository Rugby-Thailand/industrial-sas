/**
 * Customer documents: packaging standards, label samples, drawings and packing
 * reference photos. A file goes to R2 in two steps, as ticket photos do: start
 * (signed PUT) and finish. A new version replaces the old one, which stays
 * readable and is marked superseded.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { consumeActionQuota } from "../lib/actionQuota";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { deleteTicketPhoto, r2Configured } from "../lib/ticketPhotoStorage";
import {
  RECORD_LIMITS,
  isDocumentFile,
  requiredText,
  type DocumentKind,
} from "../model/customers/records";
import { siteName } from "../model/customers/places";
import { fail, ok, type Result } from "../model/result";
import {
  childOutcome,
  childWriteArgs,
  customerArgs,
  customerReadArgs,
  editCustomerRecords,
  memberNames,
  readCustomerRecords,
  readOnce,
  writeCustomerChild,
  type FieldFailure,
} from "./childWrites";
import { documentKind } from "./validators";
import { readableProducts } from "./warehouseScope";

type Row = Doc<"customerDocuments">;
const TABLE = "customerDocuments";
/** An upload nobody finished is removed after this. */
const UPLOAD_GRACE_MS = 24 * 3_600_000;
/** Expired uploads one organization's cleanup removes per transaction. */
const CLEANUP_BATCH = 50;
/** Most links one call signs. */
const MAX_SIGNED = 50;

/** On the customer's page. The other files belong to an order or a problem. */
const isListed = (row: Row) =>
  row.state === "CURRENT" || row.state === "SUPERSEDED";

const detailArgs = {
  kind: documentKind,
  title: v.string(),
  revision: v.optional(v.string()),
  siteId: v.optional(v.id("customerSites")),
  productId: v.optional(v.id("finishedGoodsProducts")),
};
type Details = {
  readonly customerId: Id<"customers">;
  readonly kind: DocumentKind;
  readonly title: string;
  readonly revision?: string | undefined;
  readonly siteId?: Id<"customerSites"> | undefined;
  readonly productId?: Id<"finishedGoodsProducts"> | undefined;
};

/**
 * `before` is the document being edited: a link it already has stays, even
 * when the site was removed since or the editor cannot see the product.
 */
async function documentDetails(
  ctx: TenantFunctionContext,
  { customerId, kind, title, revision, siteId, productId }: Details,
  mimeType: string,
  before?: Row,
): Promise<Result<Record<string, unknown>, FieldFailure>> {
  const invalid = (field: string) => fail({ code: "FIELD_INVALID", field });
  const name = requiredText(title, RECORD_LIMITS.title);
  if (!name) return invalid("title");
  if (kind === "REFERENCE_PHOTO" && !mimeType.startsWith("image/"))
    return invalid("kind");
  const version = revision?.trim();
  if (version && version.length > RECORD_LIMITS.revision)
    return invalid("revision");
  if (siteId && siteId !== before?.siteId) {
    const site = await ctx.tenantDb.get<Doc<"customerSites">>(
      "customerSites",
      siteId,
    );
    if (site?.customerId !== customerId || site.status !== "ACTIVE")
      return invalid("siteId");
  }
  if (productId && productId !== before?.productId) {
    const product = await readableProducts(ctx)(productId);
    if (product?.customerId !== customerId) return invalid("productId");
  }
  return ok({
    kind,
    title: name,
    revision: version || undefined,
    siteId,
    productId,
  });
}

const documentsIn = (
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  state: "CURRENT" | "SUPERSEDED",
) =>
  ctx.tenantDb.byIndex<Row>(TABLE, "by_orgId_customerId_state_createdAt", [
    { field: "customerId", value: customerId },
    { field: "state", value: state },
  ]);

/** Whether one more document that replaces nothing is too many. */
const atDocumentLimit = async (
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
) =>
  (await documentsIn(ctx, customerId, "CURRENT").take(RECORD_LIMITS.documents))
    .length === RECORD_LIMITS.documents;

export const listCustomerDocuments = queryWithOrg({
  ...readCustomerRecords,
  args: customerReadArgs,
  returns: v.array(
    v.object({
      documentId: v.id(TABLE),
      ...detailArgs,
      siteName: v.optional(v.string()),
      productName: v.optional(v.string()),
      mimeType: v.string(),
      size: v.number(),
      superseded: v.boolean(),
      replacesId: v.optional(v.id(TABLE)),
      version: v.number(),
      createdAt: v.number(),
      createdBy: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { customerId }) => {
    const nameOf = memberNames(ctx);
    const productOf = readableProducts(ctx);
    const siteOf = readOnce((siteId: Id<"customerSites">) =>
      ctx.tenantDb.get<Doc<"customerSites">>("customerSites", siteId),
    );
    const rows = (
      await Promise.all(
        (["CURRENT", "SUPERSEDED"] as const).map((state) =>
          documentsIn(ctx, customerId as Id<"customers">, state).take(
            RECORD_LIMITS.documents,
            "desc",
          ),
        ),
      )
    )
      .flat()
      .sort((a, b) => b.createdAt - a.createdAt);
    return Promise.all(
      rows.map(async (row) => {
        const [site, product, createdBy] = await Promise.all([
          row.siteId ? siteOf(row.siteId) : null,
          row.productId ? productOf(row.productId) : null,
          nameOf(row.createdByUserId),
        ]);
        return {
          documentId: row._id,
          kind: row.kind,
          title: row.title,
          ...(row.revision ? { revision: row.revision } : {}),
          ...(row.siteId ? { siteId: row.siteId } : {}),
          ...(site ? { siteName: siteName(site) } : {}),
          ...(row.productId ? { productId: row.productId } : {}),
          ...(product ? { productName: product.name } : {}),
          mimeType: row.mimeType,
          size: row.size,
          superseded: row.state === "SUPERSEDED",
          ...(row.replacesId ? { replacesId: row.replacesId } : {}),
          version: row.version,
          createdAt: row.createdAt,
          createdBy,
        };
      }),
    );
  },
});

export const uploadStarted = v.union(
  v.object({
    status: v.literal("pending"),
    documentId: v.id(TABLE),
    uploadUrl: v.string(),
    /** Send as the PUT's Content-Type; R2 refuses any other. */
    contentType: v.string(),
  }),
  v.object({ status: v.literal("limited"), retryAt: v.number() }),
  v.object({
    status: v.literal("refused"),
    code: v.string(),
    field: v.optional(v.string()),
  }),
);

/**
 * Start one file of a customer: a signed PUT, then `finishUpload`. A feature
 * that keeps files with its own records calls both behind its own right.
 */
export async function startUpload(
  ctx: TenantFunctionContext,
  args: Details & {
    readonly replacesId?: Id<typeof TABLE> | undefined;
    readonly contentType: string;
    readonly size: number;
    /** See `SALES` in the schema: not on the customer's page, nor counted. */
    readonly onlySales?: boolean;
  },
) {
  const refused = ({ code, field }: FieldFailure) => ({
    status: "refused" as const,
    code,
    ...(field === undefined ? {} : { field }),
  });
  const customer = await ctx.tenantDb.get<Doc<"customers">>(
    "customers",
    args.customerId,
  );
  if (!customer) return refused({ code: "NOT_FOUND" });
  if (customer.status === "ARCHIVED")
    return refused({ code: "CUSTOMER_ARCHIVED" });
  if (!isDocumentFile(args.contentType, args.size))
    return refused({ code: "FIELD_INVALID", field: "file" });
  const details = await documentDetails(ctx, args, args.contentType);
  if (!details.ok) return refused(details.error);
  if (args.replacesId) {
    const old = await ctx.tenantDb.get<Row>(TABLE, args.replacesId);
    if (old?.customerId !== args.customerId || old.state !== "CURRENT")
      return refused({ code: "FIELD_INVALID", field: "replacesId" });
  }
  if (
    !args.replacesId &&
    !args.onlySales &&
    (await atDocumentLimit(ctx, args.customerId))
  )
    return refused({ code: "TOO_MANY_DOCUMENTS" });
  return startFile(
    ctx,
    args,
    {
      customerId: args.customerId,
      ...Object.fromEntries(
        Object.entries(details.value).filter(
          ([, value]) => value !== undefined,
        ),
      ),
      ...(args.replacesId ? { replacesId: args.replacesId } : {}),
    },
    { key: "customers.documentUpload", limit: 100, windowMs: 86_400_000 },
  );
}

/**
 * A signed PUT for a file whose details were checked. Its row is removed with
 * the file when nobody finishes it in time.
 */
export async function startFile(
  ctx: TenantFunctionContext,
  {
    contentType,
    size,
  }: { readonly contentType: string; readonly size: number },
  details: Record<string, unknown>,
  limit: Parameters<typeof consumeActionQuota>[2],
) {
  if (!ctx.customerFiles) throw new Error("File storage unavailable");
  const now = Date.now();
  const actor = ctx.tenant.actor._id;
  const quota = await consumeActionQuota(ctx.tenantDb, actor, limit, now);
  if (!quota.allowed)
    return { status: "limited" as const, retryAt: now + quota.retryAfterMs };
  const r2Key = ctx.customerFiles.newKey();
  const uploadUrl = await ctx.customerFiles.signUpload(
    r2Key,
    contentType,
    size,
  );
  const documentId = (await ctx.tenantDb.insert(TABLE, {
    ...details,
    r2Key,
    mimeType: contentType,
    size,
    state: "PENDING",
    expiresAt: now + UPLOAD_GRACE_MS,
    version: 0,
    createdAt: now,
    createdByUserId: actor,
    updatedAt: now,
    updatedByUserId: actor,
  })) as Id<typeof TABLE>;
  return {
    status: "pending" as const,
    documentId,
    uploadUrl,
    contentType,
  };
}

export const startCustomerDocument = mutationWithOrg({
  ...editCustomerRecords,
  args: {
    ...customerArgs,
    ...detailArgs,
    /** The version this file replaces. */
    replacesId: v.optional(v.id(TABLE)),
    contentType: v.string(),
    size: v.number(),
  },
  returns: uploadStarted,
  handler: startUpload,
});

/** Call after a successful PUT. The version it replaces becomes superseded. */
export function finishUpload(
  ctx: TenantFunctionContext,
  args: {
    readonly customerId: Id<"customers">;
    readonly requestId: string;
    readonly documentId: Id<typeof TABLE>;
    readonly onlySales?: boolean;
  },
) {
  let replaces: Row | null = null;
  return writeCustomerChild<Row>(
    ctx,
    { ...args, expectedVersion: 0 },
    {
      table: TABLE,
      operation: "customer.document.add",
      documentId: args.documentId,
      fields: async (before, now) => {
        if (
          before?.state !== "PENDING" ||
          before.createdByUserId !== ctx.tenant.actor._id ||
          (before.expiresAt ?? 0) <= now
        )
          return fail({ code: "UPLOAD_EXPIRED" });
        if (args.onlySales) return ok({ state: "SALES", expiresAt: undefined });
        if (before.replacesId) {
          replaces = await ctx.tenantDb.get<Row>(TABLE, before.replacesId);
          // Someone else replaced it while this file was uploading.
          if (replaces?.state !== "CURRENT")
            return fail({ code: "VERSION_CONFLICT" });
        } else if (await atDocumentLimit(ctx, args.customerId))
          // Several uploads may have started below the limit.
          return fail({ code: "TOO_MANY_DOCUMENTS" });
        return ok({ state: "CURRENT", expiresAt: undefined });
      },
      after: async (documentId, now) => {
        if (replaces)
          await ctx.tenantDb.patch(TABLE, replaces._id, {
            state: "SUPERSEDED",
            supersededById: documentId as Id<typeof TABLE>,
            version: replaces.version + 1,
            updatedAt: now,
            updatedByUserId: ctx.tenant.actor._id,
          });
      },
    },
  );
}

export const finishCustomerDocument = mutationWithOrg({
  ...editCustomerRecords,
  args: {
    ...customerArgs,
    requestId: v.string(),
    documentId: v.id(TABLE),
  },
  returns: childOutcome,
  handler: finishUpload,
});

export const updateCustomerDocument = mutationWithOrg({
  ...editCustomerRecords,
  args: { ...childWriteArgs, documentId: v.id(TABLE), ...detailArgs },
  returns: childOutcome,
  handler: (ctx, args) =>
    writeCustomerChild<Row>(ctx, args, {
      table: TABLE,
      operation: "customer.document.update",
      documentId: args.documentId,
      fields: async (before) =>
        !before || !isListed(before)
          ? fail({ code: "NOT_FOUND" })
          : documentDetails(ctx, args, before.mimeType, before),
    }),
});

/** Removing the newest version brings back the one it replaced. */
export function removeDocument(
  ctx: TenantFunctionContext,
  args: {
    readonly customerId: Id<"customers">;
    readonly requestId: string;
    readonly expectedVersion: number;
    readonly documentId: Id<typeof TABLE>;
    readonly onlySales?: boolean;
  },
) {
  let restores: Row | null = null;
  return writeCustomerChild<Row>(ctx, args, {
    table: TABLE,
    operation: "customer.document.remove",
    documentId: args.documentId,
    fields: async (before) => {
      if (
        !before ||
        !(args.onlySales ? before.state === "SALES" : isListed(before))
      )
        return fail({ code: "NOT_FOUND" });
      if (before.state === "CURRENT" && before.replacesId)
        restores = await ctx.tenantDb.get<Row>(TABLE, before.replacesId);
      return ok({ state: "ARCHIVED" });
    },
    after: async (_documentId, now) => {
      if (
        restores?.state === "SUPERSEDED" &&
        restores.supersededById === args.documentId
      )
        await ctx.tenantDb.patch(TABLE, restores._id, {
          state: "CURRENT",
          supersededById: undefined,
          version: restores.version + 1,
          updatedAt: now,
          updatedByUserId: ctx.tenant.actor._id,
        });
    },
  });
}

export const removeCustomerDocument = mutationWithOrg({
  ...editCustomerRecords,
  args: { ...childWriteArgs, documentId: v.id(TABLE) },
  returns: childOutcome,
  handler: removeDocument,
});

export const signedDocument = v.object({
  documentId: v.id(TABLE),
  url: v.string(),
  /** Epoch ms after which `url` stops working. */
  expiresAt: v.number(),
});

/** Links to files the caller has already been allowed to read. */
export const signDocuments = (
  ctx: TenantFunctionContext,
  ids: readonly Id<typeof TABLE>[],
  allowed: (row: Row) => boolean,
) =>
  signFiles(
    ctx,
    ids,
    (row) =>
      row.state !== "PENDING" && row.state !== "ARCHIVED" && allowed(row),
  );

/** The same, also for one that is still on its way: `allowed` says whose. */
export async function signFiles(
  ctx: TenantFunctionContext,
  ids: readonly Id<typeof TABLE>[],
  allowed: (row: Row) => boolean,
) {
  if (ids.length > MAX_SIGNED) throw new Error("Too many links requested");
  const files = ctx.customerFiles;
  if (!files) throw new Error("File storage unavailable");
  const signed = await Promise.all(
    [...new Set(ids)].map(async (documentId) => {
      const row = await ctx.tenantDb.get<Row>(TABLE, documentId);
      if (!row || !allowed(row)) return null;
      return { documentId, ...(await files.signView(row.r2Key)) };
    }),
  );
  return signed.filter((link) => link !== null);
}

/** A mutation, so a link is never served from a query cache after it expires. */
export const signCustomerDocuments = mutationWithOrg({
  ...readCustomerRecords,
  args: { ...customerArgs, documentIds: v.array(v.id(TABLE)) },
  returns: v.array(signedDocument),
  handler: (ctx, { customerId, documentIds }) =>
    signDocuments(
      ctx,
      documentIds,
      (row) => row.customerId === customerId && isListed(row),
    ),
});

/** One organization's uploads whose time to finish has passed. */
const expiredUploads = (
  ctx: MutationCtx,
  orgId: Id<"organizations">,
  now: number,
) =>
  ctx.db.query(TABLE).withIndex("by_orgId_state_expiresAt", (q) =>
    q
      .eq("orgId", orgId)
      .eq("state", "PENDING")
      // A missing time sorts before every number, and is not an expired one.
      .gte("expiresAt", 0)
      .lte("expiresAt", now),
  );

/** Remove one organization's abandoned uploads, a batch per transaction. */
export const cleanupExpired = internalMutation({
  args: { orgId: v.id("organizations") },
  returns: v.object({ deleted: v.number() }),
  handler: async (ctx, { orgId }): Promise<{ deleted: number }> => {
    // Keys stay for a later run when the deployment cannot delete objects.
    if (!r2Configured()) return { deleted: 0 };
    const rows = await expiredUploads(ctx, orgId, Date.now()).take(
      CLEANUP_BATCH,
    );
    for (const row of rows) {
      await ctx.db.delete(TABLE, row._id);
      await deleteTicketPhoto(ctx, row.r2Key);
    }
    if (rows.length === CLEANUP_BATCH)
      await ctx.scheduler.runAfter(
        0,
        internal.customers.documents.cleanupExpired,
        { orgId },
      );
    return { deleted: rows.length };
  },
});

/** Hourly: schedule `cleanupExpired` for organizations with something to remove. */
export const dispatchCleanup = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    if (!r2Configured()) return null;
    const now = Date.now();
    const page = await ctx.db
      .query("organizations")
      .paginate({ cursor: args.cursor ?? null, numItems: 20 });
    for (const org of page.page)
      if (await expiredUploads(ctx, org._id, now).first())
        await ctx.scheduler.runAfter(
          0,
          internal.customers.documents.cleanupExpired,
          { orgId: org._id },
        );
    if (!page.isDone)
      await ctx.scheduler.runAfter(
        1_000,
        internal.customers.documents.dispatchCleanup,
        { cursor: page.continueCursor },
      );
    return null;
  },
});
