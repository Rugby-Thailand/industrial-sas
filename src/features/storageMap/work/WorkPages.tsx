"use client";

import type { DeskPage, WorkPage } from "../desk/pages";
import { LimitsPage } from "./LimitsPage";
import { PalletPage } from "./PalletPage";
import { ProblemPage } from "./ProblemPage";
import { ResultsPage } from "./ResultsPage";
import { SettlePage } from "./SettlePage";
import { SpotPage } from "./SpotPage";
import { SpotsPage } from "./SpotsPage";
import { StockPage } from "./StockPage";
import { TodoPage } from "./TodoPage";

/** What has to be done, the stock, and one spot, pallet or problem. */
export function WorkPages({
  page: { at, id = "", tab },
}: {
  readonly page: DeskPage & { readonly at: WorkPage };
}) {
  switch (at) {
    case "todo":
      return <TodoPage tab={tab} />;
    case "stock":
      return <StockPage tab={tab} />;
    case "results":
      return <ResultsPage />;
    case "spot":
      return <SpotPage id={id} />;
    case "spots":
      return <SpotsPage />;
    case "pallet":
      return <PalletPage id={id} />;
    case "limits":
      return <LimitsPage id={id || undefined} />;
    case "problem":
      return <ProblemPage id={id} about={tab === "spot" ? "spot" : "pallet"} />;
    case "settle":
      return <SettlePage id={id} />;
  }
}
