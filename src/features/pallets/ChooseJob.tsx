"use client";

import { useTranslations } from "next-intl";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Disclosure } from "@/components/ui/Disclosure";
import { EmptyState } from "@/components/ui/EmptyState";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useQuery } from "@/lib/convex/react";
import { packJobRefs, type PackJob } from "@/lib/convex/stockApi";
import { toMakeOf } from "../../../convex/model/stock/packJobs";
import { jobDays } from "./jobDays";
import { JobRow } from "./JobRow";
import { JobDays, JobsByDay } from "./JobsByDay";
import { PackHeader } from "./PackHeader";

/** Jobs that still need pallets, by the day they leave. One tap chooses. */
export function ChooseJob({
  warehouseId,
  onChoose,
}: {
  readonly warehouseId: string;
  readonly onChoose: (jobId: string) => void;
}) {
  const t = useTranslations("PalletsFloor.pack");
  return (
    <>
      <PackHeader title={t("chooseJob")} />
      <Jobs warehouseId={warehouseId} onChoose={onChoose} />
    </>
  );
}

function Jobs({ warehouseId, onChoose }: Parameters<typeof ChooseJob>[0]) {
  const t = useTranslations("PalletsFloor.pack");
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const answer = useQuery(packJobRefs.list, { warehouseId, status: "OPEN" });
  if (answer && !answer.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: answer.requestId }}
      />
    );
  if (!answer || today === undefined)
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  const jobs = answer.value.items.filter((job) => toMakeOf(job) > 0);
  // Nothing to make, but its last number or one more pallet may be asked for.
  const packed = answer.value.items.filter(
    (job) => toMakeOf(job) === 0 && job.palletsHere > 0,
  );
  const row = (job: PackJob) => (
    <JobRow key={job.id} job={job} onOpenChange={() => onChoose(job.id)} />
  );
  return (
    <>
      {jobs.length ? (
        <JobsByDay days={jobDays(jobs, today)}>{row}</JobsByDay>
      ) : (
        <EmptyState title={t("nothingToPack")} />
      )}
      {packed.length ? (
        <Disclosure plain level={2} label={t("packed")} badge={packed.length}>
          <JobDays days={jobDays(packed, today)}>{row}</JobDays>
        </Disclosure>
      ) : null}
    </>
  );
}
