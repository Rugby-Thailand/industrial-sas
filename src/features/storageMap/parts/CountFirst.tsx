"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import type { PartsTask } from "./useParts";

/**
 * After a change was refused because one of several pallets has to be counted:
 * the way to count it, and to go on with the others.
 */
export function CountFirst({
  task,
  pallets,
  onCount,
  onWithout,
}: {
  readonly task: PartsTask;
  readonly pallets: readonly Pick<BoardPallet, "id" | "code">[];
  readonly onCount: (palletId: string) => void;
  readonly onWithout: (palletId: string) => void;
}) {
  const t = useTranslations("StockPlacing.countFirst");
  const { failure } = task;
  const pallet =
    failure?.code === "COUNT_FIRST"
      ? pallets.find(({ code }) => code === failure.values?.pallet)
      : undefined;
  if (!pallet) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onCount(pallet.id)}
      >
        {t("count", { pallet: pallet.code })}
      </Button>
      {pallets.length > 1 ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onWithout(pallet.id)}
        >
          {t("without")}
        </Button>
      ) : null}
    </div>
  );
}
