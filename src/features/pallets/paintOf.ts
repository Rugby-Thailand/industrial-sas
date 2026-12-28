import type { PackJob } from "@/lib/convex/stockApi";

/** The colour of a pallet of this customer; without one, that of cardboard. */
export const paintOf = (
  customer: Pick<PackJob["customer"], "colour"> | null,
) =>
  customer && customer.colour !== null
    ? `var(--token-sign-${customer.colour})`
    : undefined;
