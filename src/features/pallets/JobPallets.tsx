"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { usePaged } from "@/features/storageKit";
import { packingRefs, type JobPallet } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { Block } from "./JobBlocks";

const FIRST = 20;

/** The page of a pallet on the storage map. */
const palletHref = (palletId: string) =>
  `${ROUTES.storageMap}?${new URLSearchParams({ at: "pallet", id: palletId })}`;

/** The pallets of a job, the newest first, and where each of them is. */
export function JobPallets({
  warehouseId,
  jobId,
}: {
  readonly warehouseId: string;
  readonly jobId: string;
}) {
  const t = useTranslations("PalletsOffice");
  const format = useFormatter();
  const whereIs = useWhere();
  const pallets = usePaged(packingRefs.bay, { warehouseId, jobId }, FIRST);
  return (
    <>
      <RowList
        flush
        aria-label={t("pallets.list")}
        className="[--row-height:2.5rem] [--row-pad:0.25rem]"
      >
        {pallets.items.map((pallet) => {
          const left = pallet.ended === "SHIPPED";
          const off = pallet.state === "gone" && !left;
          return (
            <ListRow
              key={pallet.id}
              href={palletHref(pallet.id)}
              prefetch={false}
              arrow={false}
              className="dense:min-h-8 dense:py-1"
              leading={
                <span className={cn("inline-flex", off && "invisible")}>
                  <Block state={left ? "left" : "here"} />
                </span>
              }
              title={
                <span
                  className={cn(
                    "font-medium tabular-nums",
                    off && "text-muted line-through",
                  )}
                >
                  {pallet.code}
                </span>
              }
              status={
                <span
                  className={cn(
                    "text-xs",
                    pallet.state === "missing" ? "text-danger" : "text-muted",
                  )}
                >
                  {whereIs(pallet)}
                </span>
              }
              value={
                off ? null : format.number(left ? pallet.left : pallet.pieces)
              }
            />
          );
        })}
      </RowList>
      {pallets.more ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          pending={pallets.loading}
          onClick={pallets.more}
        >
          {t("more")}
        </Button>
      ) : null}
    </>
  );
}

function useWhere() {
  const t = useTranslations("PalletsOffice.pallets");
  return ({ state, ended, place }: JobPallet) => {
    if (state === "stored") return place?.code ?? null;
    if (state !== "gone") return t(state);
    return t(
      ended === "SHIPPED" ? "left" : ended === "UNDONE" ? "undone" : "removed",
    );
  };
}
