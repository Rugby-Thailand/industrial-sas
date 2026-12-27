"use client";

import { useTranslations } from "next-intl";
import { useState, type ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { useSheetsOff } from "@/hooks/useSheetsOff";
import { Link } from "@/i18n/navigation";
import { FG_PATH, ROUTES } from "@/lib/navigation";
import { Heading } from "../shared";
import { JobScanDraftGate } from "./useJobScanDraft";

/**
 * The scan page of a warehouse that takes no new sheets says so and where to
 * go. A page that was already open when somebody switched stays: what was
 * typed and photographed is still on it, and saving answers why not.
 */
export function ScanGate(props: ComponentProps<typeof JobScanDraftGate>) {
  const t = useTranslations("JobScan");
  const off = useSheetsOff(props.warehouseId);
  const [offOnArrival] = useState(off);
  if (!off || !offOnArrival) return <JobScanDraftGate {...props} />;
  return (
    <PageContainer size="scan">
      <Heading title={t("title")} backFallbackHref={FG_PATH} />
      <Notice
        title={t("switchedOff")}
        testId="job-scan-switched-off"
        action={
          <Button asChild>
            <Link href={ROUTES.palletJobs}>{t("toPalletJobs")}</Link>
          </Button>
        }
      />
    </PageContainer>
  );
}
