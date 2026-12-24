"use client";

import { useTranslations } from "next-intl";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { palletRefs } from "@/lib/convex/stockApi";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { OWN_REASONS } from "../../../../convex/model/stock/reasons";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { useSaid } from "./TaskParts";
import { useStockTask } from "./useStockTask";
import { useWords } from "./useWords";

/** Asks before a pallet nobody finds is written off. */
export function RemoveMissing({
  pallet,
  onClose,
  onRemoved = onClose,
}: {
  readonly pallet: Pick<
    BoardPallet,
    "id" | "code" | "productId" | "pieces"
  > | null;
  readonly onClose: () => void;
  readonly onRemoved?: () => void;
}) {
  const t = useTranslations("StockWork.remove");
  const words = useWords();
  const said = useSaid();
  const { eventText } = useStockTexts();
  const { warehouseId } = useDesk();
  const task = useStockTask(palletRefs.writeOffMissing);
  return (
    <ConfirmDialog
      open={pallet !== null}
      onOpenChange={(open) => {
        if (open) return;
        task.clear();
        onClose();
      }}
      title={t("title", { pallet: pallet?.code ?? "" })}
      description={
        pallet
          ? t("hint", {
              product: words.product(pallet.productId),
              amount: words.pieces(pallet.pieces, pallet.productId),
            })
          : ""
      }
      error={task.failure?.message}
      cancelLabel={t("keep")}
      confirmLabel={t("remove")}
      pendingLabel={t("remove")}
      tone="destructive"
      pending={task.busy}
      onConfirm={() => {
        if (!pallet) return;
        task.act(
          {
            warehouseId,
            palletIds: [pallet.id],
            reason: OWN_REASONS.missing,
          },
          eventText({ key: "pallets.givenUp", values: said([pallet]) }),
          onRemoved,
        );
      }}
    />
  );
}
