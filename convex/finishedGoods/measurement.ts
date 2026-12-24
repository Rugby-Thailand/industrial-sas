/** What may be written on a waiting pallet when somebody measures it. */
import type { Doc } from "../_generated/dataModel";
import { quantityToMinor } from "../model/finishedGoods/packing";
import { validDimension } from "../model/finishedGoods/placement";
import { failure } from "./commands";

type Pallet = Doc<"finishedGoodsPallets">;

interface Measurement {
  readonly quantity: number;
  readonly lot?: string | undefined;
  readonly lengthMm?: number | undefined;
  readonly widthMm?: number | undefined;
  readonly heightMm?: number | undefined;
  readonly weightKg?: number | undefined;
}

/** Its batch or its shipment counts on the number it has. */
const quantityLock = (pallet: Pallet) =>
  pallet.packingBatchId || pallet.preparationBatchId
    ? "BATCH_QUANTITY_LOCKED"
    : pallet.shipmentId
      ? "PALLET_BOOKED"
      : null;

export function measurementRefusal(
  pallet: Pallet,
  args: Measurement,
  unit: string,
) {
  const locked = args.quantity !== pallet.quantity && quantityLock(pallet);
  if (locked) return failure(locked, "quantity");
  if (quantityToMinor(args.quantity, unit) === null)
    return failure("FIELD_INVALID", "quantity");
  for (const field of ["lengthMm", "widthMm", "heightMm"] as const)
    if (args[field] !== undefined && !validDimension(args[field]))
      return failure("FIELD_INVALID", field);
  const { weightKg } = args;
  if (weightKg !== undefined && !(weightKg > 0 && weightKg <= 1_000_000))
    return failure("FIELD_INVALID", "weightKg");
  return (args.lot?.length ?? 0) > 100 ? failure("FIELD_INVALID", "lot") : null;
}

/** Is it still the same lot? Without one and an empty one are the same. */
export const keepsLot = ({ lot }: Pick<Pallet, "lot">, typed?: string) =>
  (typed?.trim() || undefined) === (lot || undefined);
