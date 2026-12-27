/** What can still come back of something that left for a customer. */
import type { DeliveryNote } from "@/lib/convex/stockApi";
import { roundPieces } from "../../../../convex/model/stock/shipping";

export const leftOf = ({
  pieces,
  returned,
}: Pick<DeliveryNote["pallets"][number], "pieces" | "returned">) =>
  roundPieces(pieces - returned);

/** The same without the pieces of which the customer said they never came. */
export const arrivedLeft = (
  pallet: Pick<
    DeliveryNote["pallets"][number],
    "pieces" | "returned" | "missing"
  >,
) => roundPieces(leftOf(pallet) - pallet.missing);

/** Goods for one of our own buildings are confirmed there instead. */
export const canComeBack = ({
  to,
  undone,
  pallets,
}: Pick<DeliveryNote, "to" | "undone" | "pallets">) =>
  !undone &&
  to?.kind !== "BUILDING" &&
  pallets.some((pallet) => leftOf(pallet) > 0);
