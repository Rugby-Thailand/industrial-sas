"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { EmptyState } from "@/components/ui/EmptyState";
import { useCan } from "@/hooks/useCan";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import type { CountingPage, DeskPage } from "../desk/pages";
import { CountPage } from "./CountPage";
import { COUNTS } from "./CountParts";
import { CountReviewPage } from "./CountReviewPage";
import { CountsPage } from "./CountsPage";
import { CountStartPage } from "./CountStartPage";
import { ImportPage } from "./ImportPage";
import { LabelsPage } from "./LabelsPage";

type Page = DeskPage & { readonly at: CountingPage };

function pageOf({ at, id, tab }: Page): ReactNode {
  switch (at) {
    case "counts":
      return <CountsPage />;
    case "countStart":
      return <CountStartPage id={id} />;
    case "count":
      return <CountPage id={id} tab={tab} />;
    case "countReview":
      return <CountReviewPage id={id} />;
    case "import":
      return <ImportPage />;
    case "labels":
      return <LabelsPage tab={tab} />;
  }
}

/** Counting the stock, the first stock from a file, and labels. */
export function CountingPages({ page }: { readonly page: Page }) {
  const t = useTranslations("StockCounting");
  const { board, building } = useDesk();
  const grants = useEffectiveGrants();
  const mayCount = useCan("stock", "countStock");
  const mayApprove = useCan("stock", "approveStock");
  const { at } = page;
  // Half of the stock would be counted wrong. Once it was all there, a page
  // keeps what somebody typed on it.
  const [seen, setSeen] = useState<string | null>(null);
  const ready = grants?.ready === true && !board.stock.loading;
  if (ready && seen !== building.id) setSeen(building.id);
  const parent = at === "counts" ? {} : { parent: COUNTS };
  if (!ready && seen !== building.id)
    return (
      <PanelPage title={t(`page.${at}`)} {...parent}>
        <LedgerPanelStatus state={{ kind: "LOADING" }} />
      </PanelPage>
    );
  const refused =
    at === "import"
      ? !mayApprove && "mayNotImport"
      : (at === "count" || at === "countStart") && !mayCount && "mayNotCount";
  if (refused)
    return (
      <PanelPage title={t(`page.${at}`)} {...parent}>
        <EmptyState title={t(refused)} body={t(`${refused}Hint`)} />
      </PanelPage>
    );
  return pageOf(page);
}
