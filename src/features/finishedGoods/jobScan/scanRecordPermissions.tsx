"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import { ROUTES } from "@/lib/navigation";

/** Header action to open the ticket scanner; shown only with Create permission. */
export function ScanJobTicketsAction() {
  const t = useTranslations("JobScan");
  if (!useCan("scanRecords", "create")) return null;
  return (
    <Button asChild size="sm" data-testid="scan-job-tickets-action">
      <Link href={ROUTES.jobScan}>{t("title")}</Link>
    </Button>
  );
}
