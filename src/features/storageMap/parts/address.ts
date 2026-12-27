/** Addresses that several groups of pages open. */
import type { DeskPage } from "../desk/pages";

export const GOING_OUT: DeskPage = { at: "io", tab: "out" };
export const COMING_IN: DeskPage = { at: "io", tab: "in" };
/** The `tab` of the page "pieces" when they only go out of the stock. */
export const ONLY_OUT = "out";

/**
 * What the page "ship" starts with. It is kept in the `tab` of the address,
 * so that a link and a reload find it again.
 */
export type ShipStart =
  | {
      readonly kind: "product";
      readonly productId: string;
      /** One of our own buildings that needs it. */
      readonly toBuildingId?: string;
    }
  /** The same products for the same customer as something that left. */
  | { readonly kind: "again"; readonly dispatchId: string };

/** Never part of an id. */
const BETWEEN = "~";
const AGAIN = "again";

export function readShipTab(tab: string | undefined): ShipStart | null {
  const [first, second] = tab?.split(BETWEEN) ?? [];
  if (!first) return null;
  if (first === AGAIN)
    return second ? { kind: "again", dispatchId: second } : null;
  return {
    kind: "product",
    productId: first,
    ...(second ? { toBuildingId: second } : {}),
  };
}

/**
 * "Bring some here": open it in the building that has the product, with
 * `open(bringHere(...), { buildingId })`.
 */
export const bringHere = (
  productId: string,
  toBuildingId: string,
): DeskPage => ({
  at: "ship",
  tab: [productId, toBuildingId].join(BETWEEN),
});

export const shipAgain = (dispatchId: string): DeskPage => ({
  at: "ship",
  tab: [AGAIN, dispatchId].join(BETWEEN),
});
