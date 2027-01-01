/** Jobs on pallets as the pages show them. Registers no functions. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { holding } from "../model/stock/palletParts";
import { palletState, placeOf } from "./handlingPages";
import { differencesOf, valueReader } from "./jobsImportValues";
import { labelReader } from "./productsShared";
import { rowOf } from "./shared";

type Job = Doc<"stockPackJobs">;
type Pallet = Doc<"finishedGoodsPallets">;

export const jobOf = (
  ctx: TenantFunctionContext,
  args: { readonly warehouseId: string; readonly jobId: string },
) => rowOf<Job>(ctx, "stockPackJobs", args.warehouseId, args.jobId);

/**
 * A customer with the sign it has on the wall. All of it is part of the job,
 * so it needs no right to see customers.
 */
export function signedCustomerReader(ctx: TenantFunctionContext) {
  const companies = new Map<string, Promise<Doc<"customerCompanies"> | null>>();
  const companyOf = (id: Id<"customerCompanies">) => {
    const company =
      companies.get(id) ??
      ctx.tenantDb.get<Doc<"customerCompanies">>("customerCompanies", id);
    companies.set(id, company);
    return company;
  };
  const read = async (id: Id<"customers">) => {
    const customer = await ctx.tenantDb.get<Doc<"customers">>("customers", id);
    const company =
      customer?.companyId && (await companyOf(customer.companyId));
    return {
      id,
      name: customer?.name ?? "—",
      colour: customer?.signColour ?? null,
      company: company
        ? { code: company.code, name: company.name, colour: company.colour }
        : null,
    };
  };
  const customers = new Map<string, ReturnType<typeof read>>();
  return (id: Id<"customers">) => {
    const customer = customers.get(id) ?? read(id);
    customers.set(id, customer);
    return customer;
  };
}

export function jobReader(ctx: TenantFunctionContext, warehouseId: string) {
  const label = labelReader(ctx, warehouseId);
  const customer = signedCustomerReader(ctx);
  const shown = valueReader(customer, label);
  return async (job: Job) => ({
    id: job._id,
    rev: job.updatedAt,
    number: job.number,
    customer: await customer(job.customerId),
    // Without a product, the name is what the sheet says.
    product: job.productId
      ? await label(job.productId)
      : { productId: null, sku: "", name: job.productText ?? "—", unit: "" },
    productText: job.productText ?? null,
    ordered: job.ordered,
    orderedFirst: job.orderedFirst ?? null,
    perPallet: job.perPallet,
    /** Null: no day yet. It is kept for the customer until they need it. */
    deliveryOn: job.deliveryOn ?? null,
    status: job.status,
    // Its number is on the pallets, so that and the product stay as they are.
    started: job.lastNo > 0,
    closedBecause: job.closedBecause ?? null,
    closedAt: job.closedAt ?? null,
    here: job.here,
    left: job.left,
    /** Left, and the customer says they never came. They are to make again. */
    missing: job.missing ?? 0,
    palletsHere: job.palletsHere,
    palletsLeft: job.palletsLeft,
    /** Where the job is not what the last import said. */
    differs: await Promise.all(
      differencesOf(job).map(({ field, value }) => shown(field, value)),
    ),
  });
}

/** One pallet of a job, and where it is now. */
export async function jobPallet(
  ctx: TenantFunctionContext,
  line: Doc<"stockPalletLines">,
) {
  const pallet = await ctx.tenantDb.getX<Pallet>(
    "finishedGoodsPallets",
    line.palletId,
  );
  // It came back weeks later, and stands here for nobody. For this job it left.
  const cameBack = pallet.noJob === true && pallet.cameBackAt !== undefined;
  // One that was freed for others never left, and is not of this job either.
  const state = pallet.noJob ? "gone" : palletState(pallet);
  const place =
    state === "stored" && pallet.placementId
      ? await placeOf(ctx, pallet.placementId)
      : null;
  const others = await Promise.all(
    (pallet.noJob ? [] : holding(pallet.jobs ?? []))
      .filter(({ jobId }) => jobId !== line.jobId)
      .map(({ jobId }) => ctx.tenantDb.getX<Job>("stockPackJobs", jobId)),
  );
  return {
    id: pallet._id,
    code: pallet.code,
    no: line.no,
    pieces: line.pieces,
    left: line.left,
    missing: line.missing ?? 0,
    cameBack,
    /** The customer sent it back, and nobody released it yet. */
    onHold: pallet.cameBackAt !== undefined && pallet.holdReason !== undefined,
    /** The numbers of the jobs that share it, and all pieces on it. */
    others: others.map(({ number }) => number),
    onPallet: pallet.quantity,
    packedAt: pallet.packedAt ?? pallet.createdAt,
    state,
    /** How a pallet that is gone ended. */
    ended: cameBack
      ? ("SHIPPED" as const)
      : state === "gone"
        ? (pallet.retirementKind ?? "OTHER")
        : null,
    place: place && { id: place.id, code: place.code },
  };
}
