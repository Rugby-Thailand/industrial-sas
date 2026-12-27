"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { EmptyState } from "@/components/ui/EmptyState";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import { useCan } from "@/hooks/useCan";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { HOME, type DeskPage, type PlacingPage } from "../desk/pages";
import { ONLY_OUT } from "../parts/address";
import { AddPallets } from "./AddPallets";
import { BatchPage } from "./BatchPage";
import { CorrectPage } from "./CorrectPage";
import { FillPage } from "./FillPage";
import { FoundPage } from "./FoundPage";
import { HoldPage } from "./HoldPage";
import { PiecesPage } from "./PiecesPage";
import { PlacePage } from "./PlacePage";
import { MovePage, PutPage } from "./PutMove";
import { SetLotPage } from "./SetLotPage";
import { SizePage } from "./SizePage";
import { TakeOutPage } from "./TakeOutPage";
import { TidyPage } from "./TidyPage";

type Page = DeskPage & { readonly at: PlacingPage };

/** The right of each command, see `convex/stock/handling.ts` and `moves.ts`. */
const LEAD: ReadonlySet<PlacingPage> = new Set([
  "correct",
  "setLot",
  "hold",
  "takeOut",
]);

function pageOf({ at, id, tab }: Page): ReactNode {
  switch (at) {
    case "put":
      return <PutPage start={id} />;
    case "move":
      return <MovePage start={id} />;
    case "place":
      return <PlacePage id={id} />;
    case "fill":
      return <FillPage id={id} />;
    case "batch":
      return <BatchPage change={tab} />;
    case "tidy":
      return <TidyPage />;
    case "addPallets":
      return <AddPallets start={id} placeId={tab} />;
    case "size":
      return <SizePage all={tab === "all"} />;
    case "pieces":
      return <PiecesPage id={id} onlyOut={tab === ONLY_OUT} />;
    case "correct":
      return <CorrectPage id={id} />;
    case "setLot":
      return <SetLotPage productId={id} />;
    case "hold":
      return <HoldPage id={id} tab={tab} />;
    case "takeOut":
      return <TakeOutPage />;
    case "found":
      return <FoundPage id={id} />;
  }
}

/** Where pallets go, and what changes a pallet. */
export function PlacingPages({ page }: { readonly page: Page }) {
  const t = useTranslations("StockPlacing");
  const { board, building } = useDesk();
  const grants = useEffectiveGrants();
  const mayMove = useCan("stock", "movePallets");
  const mayAdd = useCan("stock", "handleGoods");
  const mayApprove = useCan("stock", "approveStock");
  const { at } = page;
  // A spot chosen on half of the stock would be the wrong one. Once it was
  // all there, a page keeps what somebody typed on it.
  const [seen, setSeen] = useState<string | null>(null);
  const ready =
    grants?.ready === true &&
    !board.stock.loading &&
    !board.unplacedLoading &&
    !board.productsLoading;
  if (ready && seen !== building.id) setSeen(building.id);
  if (!ready && seen !== building.id)
    return (
      <PanelPage title={t("title")} parent={HOME}>
        <LedgerPanelStatus state={{ kind: "LOADING" }} />
      </PanelPage>
    );
  const may = LEAD.has(at)
    ? mayApprove
    : at === "addPallets"
      ? mayAdd
      : mayMove;
  if (!may)
    return (
      <PanelPage title={t("title")} parent={HOME}>
        <EmptyState
          title={t("notAllowed")}
          body={t(LEAD.has(at) ? "askLead" : "askAdmin")}
        />
      </PanelPage>
    );
  return pageOf(page);
}
