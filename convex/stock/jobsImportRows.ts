/**
 * What one job of another system does here: add it, update the job with that
 * number, or leave it to a person. The preview and the import both ask this.
 * Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { resolveExactCustomerMatch } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { palletJobByNumber, sheetChecker } from "../lib/palletJobs";
import { customerPartKey } from "../model/customers/partNumbers";
import { JOB_TICKET_TEXT_LIMITS } from "../model/finishedGoods/jobTicketCodes";
import { isIsoDate } from "../model/hr/calendar";
import { amountOk } from "../model/stock/amounts";
import type { JobRow } from "../model/stock/jobRows";
import { numberKey, stateOf } from "../model/stock/packJobs";
import { jobProblem, pick, type JobFields } from "./jobs";
import { goWithJob } from "./jobsTogether";
import { IMPORTED_FIELDS } from "./jobsImportValues";
import { MAX_PIECES, tooLong } from "./productsShared";
import { boardProduct, stockProductRow } from "./rules";

type Job = Doc<"stockPackJobs">;
type Product = Doc<"finishedGoodsProducts">;
type Imported = NonNullable<Job["imported"]>;

export interface Problem {
  readonly code: string;
  readonly values?: Readonly<Record<string, string | number>>;
}
export type Plan =
  | { readonly kind: "SKIP"; readonly problem: Problem }
  | {
      readonly kind: "NEW";
      readonly fields: JobFields;
      readonly productText: string | undefined;
      readonly imported: Omit<Imported, "importId">;
      readonly importKey: string;
    }
  | {
      readonly kind: "KNOWN";
      readonly job: Job;
      /** Empty when nothing of the job changes. */
      readonly patch: Partial<
        Pick<
          Job,
          (typeof IMPORTED_FIELDS)[number] | "productText" | "orderedFirst"
        >
      > &
        Partial<Pick<Job, "status" | "closedAt" | "closedBecause">>;
      readonly imported: Omit<Imported, "importId">;
      readonly importKey: string;
      /** The row says something new, even when no value of the job changes. */
      readonly tells: boolean;
      /** A name of the row that the app does not know; the rest is taken. */
      readonly note: Problem | undefined;
    };

const MAX_NAME = JOB_TICKET_TEXT_LIMITS.partName;
/** As many as the stock import finds by name. */
const MAX_PRODUCTS = 5_000;
/** Old products of a customer may have the same part number. */
const MAX_SAME_PART = 20;

const skip = (code: string, values?: Problem["values"]): Plan => ({
  kind: "SKIP",
  problem: values ? { code, values } : { code },
});
const defined = <T extends object>(row: T) =>
  Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== undefined),
  ) as T;

/** The customer with exactly this name, or why nobody is taken. */
function customerFinder(ctx: TenantFunctionContext) {
  const known = new Map<string, Promise<Id<"customers"> | Problem>>();
  const find = async (name: string) => {
    const match = await resolveExactCustomerMatch(ctx.tenantDb, name);
    if (match.kind === "MATCHED") return match.customerId;
    const code = {
      UNMATCHED: "IMPORT_CUSTOMER_UNKNOWN",
      AMBIGUOUS: "IMPORT_CUSTOMER_TWO",
      ARCHIVED: "IMPORT_CUSTOMER_ARCHIVED",
    }[match.kind];
    return { code, values: { name } };
  };
  return (name: string) => {
    const found = known.get(name) ?? find(name);
    known.set(name, found);
    return found;
  };
}

/** The one active product that the row means, or null when it is not clear. */
function productFinder(ctx: TenantFunctionContext, warehouseId: string) {
  const db = ctx.tenantDb;
  const inWarehouse = { field: "warehouseId", value: warehouseId };
  let names: Promise<ReadonlyMap<string, readonly Product[]>> | undefined;
  const byName = async () => {
    const { rows } = await db
      .byIndex<Product>("finishedGoodsProducts", "by_orgId_warehouseId_sku", [
        inWarehouse,
      ])
      .upTo(MAX_PRODUCTS);
    const found = new Map<string, Product[]>();
    for (const row of rows) {
      const key = row.name.trim().toLowerCase();
      if (row.status === "ACTIVE")
        found.set(key, [...(found.get(key) ?? []), row]);
    }
    return found;
  };
  const skus = new Map<string, Promise<Product[]>>();
  const bySku = (text: string) => {
    const sku = text.toUpperCase();
    const found =
      skus.get(sku) ??
      db
        .byIndex<Product>("finishedGoodsProducts", "by_orgId_warehouseId_sku", [
          inWarehouse,
          { field: "sku", value: sku },
        ])
        .first()
        .then((row) => (row?.status === "ACTIVE" ? [row] : []));
    skus.set(sku, found);
    return found;
  };
  const byPart = async (customerId: Id<"customers">, code: string) => {
    const key = customerPartKey(code);
    if (!key) return [];
    const rows = await db
      .byIndex<Product>(
        "finishedGoodsProducts",
        "by_orgId_warehouseId_customerId_customerPartKey",
        [
          inWarehouse,
          { field: "customerId", value: customerId },
          { field: "customerPartKey", value: key },
        ],
      )
      .take(MAX_SAME_PART);
    return rows.filter(({ status }) => status === "ACTIVE");
  };
  return async (
    name: string,
    code: string,
    customerId: Id<"customers"> | undefined,
  ): Promise<Product | null> => {
    let coded: readonly Product[] = [];
    if (code) {
      coded = await bySku(code);
      if (!coded.length && customerId) coded = await byPart(customerId, code);
      if (coded.length > 1) return null;
    }
    let named: readonly Product[] = [];
    if (name) {
      named = await bySku(name);
      if (!named.length)
        named = (await (names ??= byName())).get(name.toLowerCase()) ?? [];
      if (named.length > 1 && customerId)
        named = named.filter((row) => row.customerId === customerId);
    }
    const [byCode] = coded;
    if (byCode)
      // A code and a name of two different products: nobody can tell.
      return named.length && !named.some(({ _id }) => _id === byCode._id)
        ? null
        : byCode;
    const only = named.length === 1 ? named[0]! : null;
    // The name fits, but the product is known under another number.
    return code && only?.customerPartKey ? null : only;
  };
}

/** Whether two rows, or a row and what an earlier one said, are the same. */
function sameSaid(
  a: Partial<Imported>,
  b: Partial<Imported>,
  fields: readonly (keyof Imported)[] = SAID_FIELDS,
) {
  return fields.every((field) =>
    field === "number"
      ? numberKey(a.number ?? "") === numberKey(b.number ?? "")
      : a[field] === b[field],
  );
}
const SAID_FIELDS = ["number", "productText", ...IMPORTED_FIELDS] as const;

/** Its customer cannot change alone, as others have pieces on its pallets. */
export async function sharesPallet(ctx: TenantFunctionContext, job: Job) {
  const others = await goWithJob(ctx, job);
  return "written" in others || others.length > 0;
}

/** `importId` is the import that is running, when there is one already. */
export function jobPlanner(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  importId?: string,
) {
  const customerOf = customerFinder(ctx);
  const productOf = productFinder(ctx, warehouseId);
  const sheets = sheetChecker(ctx.tenantDb, warehouseId);
  const problemOf = (job: JobFields, was?: Job) =>
    jobProblem(ctx, warehouseId, job, was, sheets);
  /** The jobs that rows of this call were for, by the number of the row. */
  const seen = new Map<string, string>();
  const changedBy = async (importId: string, jobId: string) =>
    (await ctx.tenantDb
      .byIndex<Doc<"stockJobImportChanges">>(
        "stockJobImportChanges",
        "by_orgId_importId_jobId",
        [
          { field: "importId", value: importId },
          { field: "jobId", value: jobId },
        ],
      )
      .first()) !== null;

  /** The job with this number, or the one an import had under it. */
  async function jobFor(key: string) {
    const same = await palletJobByNumber(ctx.tenantDb, warehouseId, key);
    if (same) return same;
    const [before] = await ctx.tenantDb
      .byIndex<Job>("stockPackJobs", "by_orgId_warehouseId_importKey", [
        { field: "warehouseId", value: warehouseId },
        { field: "importKey", value: key },
      ])
      .take(1, "desc");
    return before ?? null;
  }

  return async function plan(row: JobRow): Promise<Plan> {
    const number = row.number.trim();
    const key = numberKey(number);
    if (!key) return skip("JOB_NUMBER_NEEDED");
    const customerName = row.customer?.trim() ?? "";
    const productName = row.product?.trim() ?? "";
    const productCode = row.productCode?.trim() ?? "";
    const long = tooLong(
      { customerName, productName, productCode },
      MAX_NAME,
    )?.error;
    if (long) return skip(long.code, long.values);
    for (const value of [row.ordered, row.perPallet])
      if (value !== undefined && !amountOk(value, "", MAX_PIECES))
        return skip("PIECES_INVALID");
    if (row.deliveryOn !== undefined && !isIsoDate(row.deliveryOn))
      return skip("DATE_INVALID");

    const job = await jobFor(key);
    const found = customerName ? await customerOf(customerName) : undefined;
    const customerProblem = typeof found === "object" ? found : undefined;
    const customerId = typeof found === "string" ? found : undefined;
    const product = await productOf(
      productName,
      productCode,
      customerId ?? job?.customerId,
    );
    const productText = productName || productCode || undefined;
    const said = defined({
      number,
      customerId,
      productId: product?._id,
      productText,
      ordered: row.ordered,
      perPallet: row.perPallet,
      deliveryOn: row.deliveryOn,
    }) as Omit<Imported, "importId">;

    if (!job) {
      if (customerProblem)
        return skip(customerProblem.code, customerProblem.values);
      const perPallet =
        row.perPallet ??
        (product
          ? boardProduct(product, await stockProductRow(ctx, product._id))
              .perPallet
          : undefined);
      const missing = [
        !customerId && "customer",
        !productText && "product",
        row.ordered === undefined && "ordered",
        perPallet === undefined && "perPallet",
        !row.deliveryOn && "deliveryOn",
      ].filter(Boolean);
      if (missing.length)
        return skip("IMPORT_MISSING", { columns: missing.join(",") });
      const fields = pick({
        number,
        customerId: customerId!,
        ...(product ? { productId: product._id } : {}),
        ordered: row.ordered!,
        perPallet: perPallet!,
        deliveryOn: row.deliveryOn!,
      });
      const problem = await problemOf(fields);
      if (problem) return skip(problem.error.code, problem.error.values);
      return {
        kind: "NEW",
        fields,
        productText: product ? undefined : productText,
        imported: { ...said, perPallet: perPallet! },
        importKey: key,
      };
    }

    if (job.closedBecause === "CANCELLED")
      return skip("IMPORT_CANCELLED", { number: job.number });
    const before = job.imported;
    const { importId: _, ...earlier } = before ?? {};
    const twice = skip("IMPORT_TWICE", { number: job.number });
    // A job that was renumbered here can be meant by two numbers of one file.
    if ((seen.get(job._id) ?? key) !== key) return twice;
    seen.set(job._id, key);
    if (importId && (await changedBy(importId, job._id))) {
      const names = SAID_FIELDS.filter((field) => said[field] !== undefined);
      return before?.importId === importId && sameSaid(said, before, names)
        ? {
            ...{ kind: "KNOWN", job, patch: {}, imported: earlier },
            ...{ importKey: job.importKey ?? key, tells: false },
            note: undefined,
          }
        : twice;
    }

    const patch: Record<string, unknown> = {};
    for (const field of IMPORTED_FIELDS) {
      const next = said[field];
      const now = job[field];
      if (next === undefined || next === now) continue;
      // A value that nobody changed by hand follows. A job without a product
      // takes the first one. The product on packed pallets stays. That a job
      // has no day is what the office chose, so a file gives it none.
      const follows =
        field === "productId"
          ? now === undefined || (now === before?.[field] && !job.lastNo)
          : now !== undefined && now === before?.[field];
      if (follows) patch[field] = next;
    }
    if (
      !job.productId &&
      !patch["productId"] &&
      productText &&
      productText !== job.productText &&
      job.productText === before?.productText
    )
      patch["productText"] = productText;
    if (Object.keys(patch).length) {
      const merged = pick({
        ...job,
        ...(patch as Partial<JobFields>),
      });
      const problem = await problemOf(merged, job);
      if (problem) return skip(problem.error.code, problem.error.values);
      // A pallet goes to one customer: whoever shares it is asked by the page.
      if (patch["customerId"] !== undefined && (await sharesPallet(ctx, job)))
        return skip("IMPORT_SHARED", { number: job.number });
      if (patch["ordered"] !== undefined) {
        const fewer = merged.ordered < (job.orderedFirst ?? 0);
        const { status, closedAt, closedBecause } = stateOf(
          { ...job, ordered: merged.ordered },
          job.closedAt ?? Date.now(),
        );
        Object.assign(patch, {
          orderedFirst: fewer ? job.orderedFirst : undefined,
          status,
          closedAt,
          closedBecause,
        });
      }
    }
    const imported = { ...earlier, ...said };
    // The office may have chosen the product of a name that nobody knew.
    const unknownProduct =
      job.productId !== undefined &&
      productText !== undefined &&
      !product &&
      (productText !== before?.productText ||
        job.productId === before.productId);
    return {
      ...{ kind: "KNOWN", job, patch, imported, importKey: key },
      tells:
        Object.keys(patch).length > 0 ||
        !before ||
        !sameSaid(imported, before) ||
        job.importKey !== key,
      note: customerProblem
        ? { ...customerProblem, code: `${customerProblem.code}_KEPT` }
        : unknownProduct
          ? {
              code: "IMPORT_PRODUCT_UNKNOWN_KEPT",
              values: { name: productText },
            }
          : undefined,
    };
  };
}
