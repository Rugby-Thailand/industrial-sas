"use client";

import { useEffect } from "react";
import { useQuery } from "@/lib/convex/react";
import { packingRefs } from "@/lib/convex/stockApi";
import { StickerPrint } from "./StickerPrint";

/** The sticker of one pallet, read and sent to the printer. */
export default function StickerFetch({
  warehouseId,
  palletId,
  onSent,
  onFail,
}: {
  readonly warehouseId: string;
  readonly palletId: string;
  readonly onSent: () => void;
  /** The pallet cannot be read. */
  readonly onFail: () => void;
}) {
  const answer = useQuery(packingRefs.stickers, {
    warehouseId,
    palletIds: [palletId],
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
