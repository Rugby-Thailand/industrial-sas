"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import { palletRefs, type StockUnplaced } from "@/lib/convex/stockApi";
import { OWN_REASONS } from "../../../../convex/model/stock/reasons";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { useWords } from "../parts/useWords";
import { GonePallet } from "./GonePallet";
import { PlaceChoice } from "./PlaceChoice";
import { MainButton, TaskState, useSaid } from "../parts/TaskParts";
import { useHeldDesk, useParts } from "../parts/useParts";
import { usePlaceChoice } from "./usePlaceChoice";

type Missing = StockUnplaced["missing"][number];

/** A count did not find it. Somebody has, or it is given up. */
export function FoundPage({ id }: { readonly id?: string | undefined }) {
  const { board } = useDesk();
  const live = board.unplaced.missing.find((pallet) => pallet.id === id);
  const [pallet, setPallet] = useState(live);
  // Found again, it leaves the list before the page has closed.
  if (live && live !== pallet) setPallet(live);
  return pallet ? <Found pallet={pallet} here={!!live} /> : <GonePallet />;
}

function Found({
  pallet,
  here,
}: {
  readonly pallet: Missing;
  /** It is still missing. */
  readonly here: boolean;
}) {
  const t = useTranslations("StockPlacing.found");
  const words = useWords();
  const said = useSaid();
  const { eventText } = useStockTexts();
  const { warehouseId } = useDesk();
  const mayRemove = useCan("stock", "approveStock");
  const found = useParts(palletRefs.found);
  const removed = useParts(palletRefs.writeOffMissing);
  const { board } = useHeldDesk(found.held || removed.held);
  const pallets = useMemo(() => [pallet], [pallet]);
  const choice = usePlaceChoice({
    board,
    pallets,
    start: pallet.lastPlaceId,
  });
  if (!here && !found.held && !removed.held) return <GonePallet />;

  const { chosen, scanned } = choice;
  const scan = board.rules.scanLabels;
  const busy = found.busy || removed.busy;
  const measured = pallet.h !== null;
  const put = () => {
    if (!chosen || (scan && !scanned)) return;
    const { id, code } = chosen.state.place;
    removed.clear();
    found.run(
      [
        {
          ids: [pallet.id],
          content: {
            warehouseId,
            palletId: pallet.id,
            locationId: id,
            ...(scanned ? { scanned } : {}),
          },
        },
      ],
      eventText({
        key: "pallets.found",
        values: { pallet: pallet.code, place: code },
      }),
    );
  };
  const remove = () => {
    found.clear();
    removed.run(
      [
        {
          ids: [pallet.id],
          content: {
            warehouseId,
            palletIds: [pallet.id],
            reason: OWN_REASONS.missing,
          },
        },
      ],
      eventText({ key: "pallets.givenUp", values: said(pallets) }),
    );
  };
  const last =
    pallet.lastPlaceId === undefined
      ? undefined
      : board.stock.byId.get(pallet.lastPlaceId)?.place.code;
  return (
    <PanelPage
      title={t("title", { pallet: pallet.code })}
      facts={words.line(
        words.product(pallet.productId),
        words.pieces(pallet.pieces, pallet.productId),
        last !== undefined && t("last", { spot: last }),
      )}
      parent={HOME}
      onSubmit={put}
      foot={
        <>
          {mayRemove ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={remove}
            >
              {t("remove")}
            </Button>
          ) : null}
          {measured && chosen ? (
            <MainButton busy={busy} disabled={scan && !scanned}>
              {t("put", { spot: chosen.state.place.code })}
            </MainButton>
          ) : null}
        </>
      }
    >
      <p className="text-sm text-muted">{t(mayRemove ? "hintLead" : "hint")}</p>
      {measured ? (
        <PlaceChoice
          choice={choice}
          board={board}
          pallets={pallets}
          scanFor={scan ? "placed" : undefined}
        />
      ) : (
        <Notice tone="warning" title={t("noSize")} />
      )}
      <TaskState task={removed.busy || removed.failure ? removed : found} />
    </PanelPage>
  );
}
