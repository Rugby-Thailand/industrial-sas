/** Pallets by the last digits of their number. Registers no functions. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { palletDigits } from "../model/stock/palletDigits";
import { palletState } from "./handlingPages";
import { signedCustomerReader } from "./jobsReading";
import { ownerReader } from "./palletJobs";
import { labelReader } from "./productsShared";

type Pallet = Doc<"finishedGoodsPallets">;

/** How many are listed, and how many numbers are tried for them. */
const FOUND = 8;
const TRIED = 100;
/** Pallet numbers have at least this many digits (`nextPalletCodes`). */
const DIGITS = 6;

/** Up to five pallets in stock whose number ends in these digits. */
export async function palletsEndingIn(
  ctx: TenantFunctionContext,
  args: { readonly warehouseId: Id<"warehouses"> },
  text: string,
) {
  const digits = palletDigits(text);
  if (!digits) return [];
  const counter = await ctx.tenantDb
    .byIndex<Doc<"finishedGoodsCounters">>(
      "finishedGoodsCounters",
      "by_orgId_warehouseId",
      [{ field: "warehouseId", value: args.warehouseId }],
    )
    .unique();
  const last = counter?.palletSequence ?? 0;
  const label = labelReader(ctx, args.warehouseId);
  const customer = signedCustomerReader(ctx);
  const owner = ownerReader(ctx);
  const items = [];
  for (const number of endingIn(digits, last)) {
    const [pallet] = await ctx.tenantDb
      .byIndex<Pallet>("finishedGoodsPallets", "by_orgId_warehouseId_code", [
        { field: "warehouseId", value: args.warehouseId },
        {
          field: "code",
          value: `P-${String(number).padStart(DIGITS, "0")}`,
        },
      ])
      .take(1);
    if (!pallet || palletState(pallet) === "gone") continue;
    const own = await owner(pallet);
    items.push({
      id: pallet._id,
      code: pallet.code,
      pieces: pallet.quantity,
      product: await label(pallet.productId),
      job: own && {
        number: own.job.number,
        /** So many other jobs share it. */
        more: own.all.length - 1,
        customer: await customer(own.job.customerId),
      },
    });
    if (items.length === FOUND) break;
  }
  return items;
}

/**
 * The numbers up to `last` that end in these digits: the number itself first,
 * because that is mostly meant, then the newest.
 */
function endingIn(digits: string, last: number) {
  const typed = Number(digits);
  const step = 10 ** digits.length;
  const numbers = typed > 0 && typed <= last ? [typed] : [];
  for (
    let number = Math.floor((last - typed) / step) * step + typed;
    number > typed && numbers.length < TRIED;
    number -= step
  )
    numbers.push(number);
  return numbers;
}
