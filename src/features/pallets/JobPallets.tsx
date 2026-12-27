"use client";

import { Printer } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { usePaged } from "@/features/storageKit";
import { packingRefs, type JobPallet } from "@/lib/convex/stockApi";
import { mapPalletPath } from "@/lib/storageMapPaths";
import { cn } from "@/lib/utils";
import { Block } from "./JobBlocks";
import { StickerSaid, useStickerPrint } from "./useStickerPrint";

const FIRST = 20;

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
  const { asked, sheet, print } = useStickerPrint(warehouseId);
  const printed = pallets.items.find(({ id }) => asked?.palletId === id);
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
              href={mapPalletPath(pallet.id)}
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
                  {/* The jobs that share it with this one. */}
                  {pallet.others.map((number) => (
                    <span
                      key={number}
                      className="text-xs font-normal text-muted"
                    >
                      {" "}
                      <span className="inline-block">+ {number}</span>
                    </span>
                  ))}
                </span>
              }
              status={
                <span
                  className={cn(
                    "text-xs",
                    pallet.state === "missing" || pallet.missing
                      ? "text-danger"
                      : "text-muted",
                  )}
                >
                  {whereIs(pallet)}
                </span>
              }
              value={
                off ? null : format.number(left ? pallet.left : pallet.pieces)
              }
              actions={
                // A pallet that is gone needs no sticker. Its row stays level.
                pallet.state === "gone" ? (
                  <span className="size-9" />
                ) : (
                  <IconButton
                    label={t("pallets.print", { pallet: pallet.code })}
                    onClick={() => print(pallet.id)}
                  >
                    <Printer aria-hidden="true" />
                  </IconButton>
                )
              }
            />
          );
        })}
      </RowList>
      <StickerSaid asked={printed ? asked : null} code={printed?.code} />
      {sheet}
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
  return ({ state, ended, place, missing, cameBack, onHold }: JobPallet) => {
    // It has its number still, but is of no job any more.
    if (cameBack) return t("cameBack");
    if (missing) return t("notArrived", { pieces: missing });
    if (state === "stored") return place?.code ?? null;
    if (state === "waiting" && onHold) return t("onHold");
    if (state !== "gone") return t(state);
    return t(
      ended === "SHIPPED" ? "left" : ended === "UNDONE" ? "undone" : "removed",
    );
  };
}
