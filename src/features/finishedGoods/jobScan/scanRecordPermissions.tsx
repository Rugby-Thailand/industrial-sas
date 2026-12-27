"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/useCan";
import { useSheetsOff } from "@/hooks/useSheetsOff";
import { Link } from "@/i18n/navigation";
import { ROUTES } from "@/lib/navigation";

/** Header action to open the ticket scanner; shown only with Create permission. */
export function ScanJobTicketsAction() {
  const t = useTranslations("JobScan");
  const off = useSheetsOff();
  if (!useCan("scanRecords", "create") || off) return null;
  return (
    <Button asChild size="sm" data-testid="scan-job-tickets-action">
      <Link href={ROUTES.jobScan}>{t("title")}</Link>
    </Button>
  );
}

/** Back from the records leads to the scan page, unless that is switched off. */
export function useRecordsBack(): string {
  return useSheetsOff() ? ROUTES.palletFloor : ROUTES.jobScan;
}
