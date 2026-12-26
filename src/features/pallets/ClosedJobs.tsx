"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { RowList } from "@/components/ui/ListRow";
import { usePaged } from "@/features/storageKit";
import { packJobRefs, type PackJob } from "@/lib/convex/stockApi";
import { JobRow } from "./JobRow";

interface ClosedJobsProps {
  readonly warehouseId: string;
  /** What is under an open row. */
  readonly children: (job: PackJob) => ReactNode;
}

/** Jobs that are done or cancelled. They are read when somebody asks. */
export function ClosedJobs(props: ClosedJobsProps) {
  const t = useTranslations("PalletsOffice");
  return (
    <Disclosure plain label={t("closed")}>
      <ClosedList {...props} />
    </Disclosure>
  );
}

function ClosedList({ warehouseId, children }: ClosedJobsProps) {
  const t = useTranslations("PalletsOffice");
  const jobs = usePaged(packJobRefs.list, { warehouseId, status: "CLOSED" });
  const [open, setOpen] = useState<string | null>(null);
  if (jobs.denied !== undefined)
    return (
      <LedgerPanelStatus state={{ kind: "DENIED", requestId: jobs.denied }} />
    );
  if (jobs.items.length === 0)
    return (
      <p role="status" className="py-2 text-sm text-muted">
        {t(jobs.loading ? "loading" : "noneClosed")}
      </p>
    );
  return (
    <>
      <RowList flush>
        {jobs.items.map((job) => (
          <JobRow
            key={job.id}
            job={job}
            open={open === job.id}
            onOpenChange={(next) => setOpen(next ? job.id : null)}
          >
            {children(job)}
          </JobRow>
        ))}
      </RowList>
      {jobs.more ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          pending={jobs.loading}
          onClick={jobs.more}
        >
          {t("more")}
        </Button>
      ) : null}
    </>
  );
}
