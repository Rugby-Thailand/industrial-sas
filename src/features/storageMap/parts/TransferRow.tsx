"use client";

import { Building2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/ListRow";
import { ErrorNotice } from "@/components/ui/Notice";
import type { RefValue } from "@/lib/convex/clientRef";
import { transferRefs } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { RowIcon } from "./RowIcon";
import { useRights } from "./useRights";
import { useStockTask } from "./useStockTask";
import { useWords } from "./useWords";

type Transfer = NonNullable<
  RefValue<typeof transferRefs.coming>
>["items"][number];

/**
 * What another building sent, and this one has not confirmed yet. One press
 * says that all of it is here, with Undo. The row opens the pallets, for when
 * some are missing or every label is scanned.
 */
export function TransferRow({ transfer }: { readonly transfer: Transfer }) {
  const t = useTranslations("StockMap.transfer");
  const words = useWords();
  const { warehouseId, board, open } = useDesk();
  const { goods } = useRights();
  const task = useStockTask(transferRefs.arrive);
  const { id, from, pallets, sentAt, reference, number } = transfer;
  const about = { count: pallets.length, building: from.name };
  const look = () => open({ at: "arrive", id });
  return (
    <ListRow
      arrow={false}
      leading={<RowIcon icon={Building2} said={t("kind")} />}
      title={t("from", { building: from.name })}
      facts={words.line(
        words.moment(sentAt),
        words.pallets(pallets.length),
        reference ?? number,
      )}
      onOpen={look}
      actions={
        goods ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            pending={task.busy}
            aria-label={t("allArrived", about)}
            onClick={() => {
              if (board.rules.flow.label === "must") look();
              else
                task.act(
                  {
                    warehouseId,
                    transferId: id,
                    palletIds: pallets.map((pallet) => pallet.id),
                    lost: false,
                  },
                  t("done", about),
                );
            }}
          >
            {t("arrived")}
          </Button>
        ) : null
      }
      footer={<ErrorNotice message={task.failure?.message ?? null} />}
    />
  );
}
