/**
 * Drawings and files of a quotation. Each is a document of the customer
 * (`convex/customers/documents.ts`), so it is also on the customer's page and
 * counts there. Everybody who works on the quotation can open them.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  finishUpload,
  removeDocument,
  signDocuments,
  signedDocument,
  startUpload,
  uploadStarted,
} from "../customers";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { SALES_PERMISSION_CODES } from "../model/authorization/navigationPermissions";
import { ok, type Result } from "../model/result";
import {
  QUOTATION_LIMITS as LIMITS,
  type Rights,
  type Step,
} from "../model/sales/quotations";
import { readLinks } from "./fileRows";
import {
  commandArgs,
  loadQuotation,
  loadVersion,
  onQuotation,
  outcome,
  refuse,
  rightsOf,
  runSalesCommand,
  seenBy,
  type Change,
  type Quotation,
  type Refusal,
} from "./shared";

/** Whoever has a step before the yes adds files; an approver only looks. */
export const FILE_EDITORS = [
  CODE.quotations.contactCustomer,
  CODE.quotations.workOutCost,
  CODE.quotations.setPrice,
] as const;
const DOCUMENT = "customerDocuments";
const quotationId = v.id("salesQuotations");
const documentId = v.id(DOCUMENT);

/** The quotation, when this person may open it and it is not over. */
async function openFor(
  ctx: TenantFunctionContext,
  id: Id<"salesQuotations">,
  rights: Rights,
): Promise<Result<Quotation, Refusal>> {
  const quotation = await loadQuotation(ctx, id);
  if (
    quotation === null ||
    seenBy(rights, quotation, await loadVersion(ctx, quotation)) === null
  )
    return refuse("NOT_FOUND");
  return quotation.open ? ok(quotation) : refuse("STEP_IS_OVER");
}

/** The first of two steps: send the file to `uploadUrl`, then `finish`. */
export const start = mutationWithOrg({
  anyPermissionCodes: FILE_EDITORS,
  target: onQuotation,
  args: {
    quotationId,
    title: v.string(),
    kind: v.union(v.literal("DRAWING"), v.literal("OTHER")),
    contentType: v.string(),
    size: v.number(),
  },
  returns: uploadStarted,
  handler: async (ctx, { quotationId: id, ...file }) => {
    const quotation = await openFor(ctx, id, await rightsOf(ctx));
    if (!quotation.ok)
      return { status: "refused" as const, ...quotation.error };
    if ((await readLinks(ctx, id)).length >= LIMITS.files)
      return { status: "refused" as const, code: "TOO_MANY_FILES" };
    return await startUpload(ctx, {
      customerId: quotation.value.customerId,
      ...file,
    });
  },
});

/** Files have no part in `revision`, so nobody's open page goes stale. */
const unchanged = (quotation: Quotation) => ({
  quotationId: quotation._id,
  revision: quotation.revision,
  status: quotation.status,
  versionNo: quotation.versionNo,
});

const fileCommand = (
  ctx: TenantFunctionContext,
  operation: string,
  args: {
    readonly requestId: string;
    readonly quotationId: Id<"salesQuotations">;
  },
  run: (
    quotation: Quotation,
    change: Change,
  ) => Promise<Result<unknown, Refusal>>,
) =>
  runSalesCommand(
    ctx,
    { operation: `sales.quotation.${operation}`, args, fields: ["files"] },
    async (change) => {
      const quotation = await openFor(ctx, args.quotationId, change.rights);
      if (!quotation.ok) return quotation;
      const done = await run(quotation.value, change);
      return done.ok ? ok(unchanged(quotation.value)) : done;
    },
  );

/** Whose step the file came with: the one that is on now, when it is theirs. */
const stepOf = (quotation: Quotation, rights: Rights): Step =>
  [...rights].find((step) => step === quotation.waitsFor) ??
  [...rights].find((step) => step !== "APPROVE") ??
  "CONTACT";

/** After the upload. The customer does not get it until somebody says so. */
export const finish = mutationWithOrg({
  anyPermissionCodes: FILE_EDITORS,
  target: onQuotation,
  args: { ...commandArgs, quotationId, documentId },
  returns: outcome,
  handler: (ctx, args) =>
    fileCommand(ctx, "addFile", args, async (quotation, change) => {
      if ((await readLinks(ctx, quotation._id)).length >= LIMITS.files)
        return refuse("TOO_MANY_FILES");
      const document = await ctx.tenantDb.get<Doc<typeof DOCUMENT>>(
        DOCUMENT,
        args.documentId,
      );
      if (document === null) return refuse("UPLOAD_EXPIRED");
      const saved = await finishUpload(ctx, {
        customerId: quotation.customerId,
        requestId: args.requestId,
        documentId: args.documentId,
      });
      if (!saved.ok) return refuse(saved.code);
      await ctx.tenantDb.insert("salesQuotationFiles", {
        quotationId: quotation._id,
        documentId: args.documentId,
        addedBy: stepOf(quotation, change.rights),
        toCustomer: false,
        sent: false,
        byUserId: change.actor,
        at: change.now,
      });
      await change.log(quotation, "FILE_ADDED", { text: document.title });
      return ok(null);
    }),
});

/** Whether the customer gets this file with the next version that is sent. */
export const setForCustomer = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onQuotation,
  args: {
    ...commandArgs,
    quotationId,
    documentId,
    toCustomer: v.boolean(),
  },
  returns: outcome,
  handler: (ctx, args) =>
    fileCommand(ctx, "setFileForCustomer", args, async (quotation) => {
      const link = (await readLinks(ctx, quotation._id)).find(
        (row) => row.documentId === args.documentId,
      );
      if (link === undefined) return refuse("NOT_FOUND");
      await ctx.tenantDb.patch("salesQuotationFiles", link._id, {
        toCustomer: args.toCustomer,
      });
      return ok(null);
    }),
});

/** A file that went to the customer stays with the version it went with. */
export const remove = mutationWithOrg({
  anyPermissionCodes: FILE_EDITORS,
  target: onQuotation,
  args: { ...commandArgs, quotationId, documentId },
  returns: outcome,
  handler: (ctx, args) =>
    fileCommand(ctx, "removeFile", args, async (quotation, change) => {
      const link = (await readLinks(ctx, quotation._id)).find(
        (row) => row.documentId === args.documentId,
      );
      if (link === undefined) return refuse("NOT_FOUND");
      if (link.sent) return refuse("FILE_WAS_SENT");
      const document = await ctx.tenantDb.get<Doc<typeof DOCUMENT>>(
        DOCUMENT,
        args.documentId,
      );
      if (document !== null && document.state !== "ARCHIVED") {
        const removed = await removeDocument(ctx, {
          customerId: quotation.customerId,
          requestId: args.requestId,
          expectedVersion: document.version,
          documentId: args.documentId,
        });
        if (!removed.ok) return refuse(removed.code);
      }
      await ctx.tenantDb.delete("salesQuotationFiles", link._id);
      await change.log(quotation, "FILE_REMOVED", { text: document?.title });
      return ok(null);
    }),
});

/** Links to open files. A mutation, so an old link never comes from a cache. */
export const sign = mutationWithOrg({
  anyPermissionCodes: SALES_PERMISSION_CODES,
  target: onQuotation,
  args: { quotationId, documentIds: v.array(documentId) },
  returns: v.array(signedDocument),
  handler: async (ctx, { quotationId: id, documentIds }) => {
    const quotation = await loadQuotation(ctx, id);
    if (
      quotation === null ||
      seenBy(
        await rightsOf(ctx),
        quotation,
        await loadVersion(ctx, quotation),
      ) === null
    )
      return [];
    const own = new Set(
      (await readLinks(ctx, id)).map((link) => link.documentId),
    );
    return await signDocuments(ctx, documentIds, (row) => own.has(row._id));
  },
});
