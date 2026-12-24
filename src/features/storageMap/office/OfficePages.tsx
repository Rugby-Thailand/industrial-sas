"use client";

import type { DeskPage, OfficePage } from "../desk/pages";
import { EntryPage } from "./EntryPage";
import { LayoutsPage } from "./LayoutsPage";
import { MeasuresPage } from "./MeasuresPage";
import { ReportsPage } from "./ReportsPage";
import { SettingsPage } from "./SettingsPage";
import { SetupPage } from "./SetupPage";
import { SummaryPage } from "./SummaryPage";

export function OfficePages({
  page,
}: {
  readonly page: DeskPage & { readonly at: OfficePage };
}) {
  switch (page.at) {
    case "reports":
      return <ReportsPage tab={page.tab} />;
    case "entry":
      return <EntryPage id={page.id} />;
    case "settings":
      return <SettingsPage />;
    case "setup":
      return <SetupPage />;
    case "layouts":
      return <LayoutsPage />;
    case "measures":
      return <MeasuresPage id={page.id} />;
    case "summary":
      return <SummaryPage />;
  }
}
