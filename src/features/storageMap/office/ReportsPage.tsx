"use client";

import { useTranslations } from "next-intl";
import { Segmented } from "@/components/ui/Segmented";
import { useCan } from "@/hooks/useCan";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { FlowReport } from "./FlowReport";
import { HistoryReport } from "./HistoryReport";
import { LossesReport } from "./LossesReport";
import { ValueReport } from "./ValueReport";

const REPORTS = {
  history: HistoryReport,
  value: ValueReport,
  losses: LossesReport,
  flow: FlowReport,
} as const;
type Report = keyof typeof REPORTS;
const NAMES = Object.keys(REPORTS) as readonly Report[];

export function ReportsPage({ tab }: { readonly tab: string | undefined }) {
  const t = useTranslations("StockOffice.reports");
  const { open } = useDesk();
  const seesCosts = useCan("stock", "seeCosts");
  const shown = NAMES.filter((name) => name !== "value" || seesCosts);
  const name = shown.find((one) => one === tab) ?? "history";
  const Page = REPORTS[name];
  return (
    <PanelPage title={t("title")}>
      <Segmented
        fill
        label={t("title")}
        value={name}
        options={shown.map((value) => ({ value, label: t(`tabs.${value}`) }))}
        onValueChange={(next) =>
          open({ at: "reports", tab: next }, { replace: true })
        }
        className="[&_label]:px-1"
      />
      <Page />
    </PanelPage>
  );
}
