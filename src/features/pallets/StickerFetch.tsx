"use client";

import { useEffect } from "react";
import { useQuery } from "@/lib/convex/react";
import { packingRefs } from "@/lib/convex/stockApi";
import { StickerPrint } from "./StickerPrint";

/** The stickers of these pallets, read and sent to the printer in this order. */
export default function StickerFetch({
  warehouseId,
  palletIds,
  onSent,
  onFail,
}: {
  readonly warehouseId: string;
  readonly palletIds: readonly string[];
  readonly onSent: () => void;
  /** The pallets cannot be read. */
  readonly onFail: () => void;
}) {
  const answer = useQuery(packingRefs.stickers, {
    warehouseId,
    palletIds,
  });
  const failed = answer !== undefined && !(answer.ok && answer.value);
  useEffect(() => {
    if (failed) onFail();
  });
  return answer?.ok && answer.value ? (
    <StickerPrint
      pallets={answer.value.pallets}
      style={answer.value.sticker}
      onDone={onSent}
    />
  ) : null;
}
