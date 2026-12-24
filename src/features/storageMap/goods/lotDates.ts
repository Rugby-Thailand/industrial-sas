import type { LotPage } from "@/lib/convex/stockApi";

/** Pallets that do not have the date of their lot: saving it gives it to them. */
export const palletsBehind = ({
  expiresOn,
  pallets,
}: Pick<LotPage, "expiresOn" | "pallets">) =>
  expiresOn === null
    ? []
    : pallets.filter((pallet) => pallet.expiresOn !== expiresOn);
