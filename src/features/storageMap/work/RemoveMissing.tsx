"use client";

import { useTranslations } from "next-intl";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { useWords } from "../parts/useWords";
import type { Steps } from "./useSteps";

/** Asks before a pallet nobody finds is written off. */
export function RemoveMissing({
  pallet,
  steps,
  onClose,
  onRemoved = onClose,
}: {
  readonly pallet: Pick<
    BoardPallet,
    "id" | "code" | "productId" | "pieces"
  > | null;
  readonly steps: Steps;
  readonly onClose: () => void;
  readonly onRemoved?: () => void;
}) {
  const t = useTranslations("StockWork.remove");
  const words = useWords();
  const { remove } = steps;
  return (
    <ConfirmDialog
      open={pallet !== null}
      onOpenChange={(open) => {
        if (open) return;
        remove.clear();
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
      error={remove.failure?.message}
      cancelLabel={t("keep")}
      confirmLabel={t("remove")}
      pendingLabel={t("remove")}
      tone="destructive"
      pending={remove.busy}
      onConfirm={() => {
        if (!pallet) return;
        steps.removeMissing(
          { id: pallet.id, product: words.product(pallet.productId) },
          onRemoved,
        );
      }}
    />
  );
}
