"use client";

import { Camera, Printer } from "lucide-react";
import { useTranslations } from "next-intl";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useQuery } from "@/lib/convex/react";
import { packJobRefs, type PackJob } from "@/lib/convex/stockApi";
import { toMakeOf } from "../../../convex/model/stock/packJobs";
import { jobDays } from "./jobDays";
import { JobRow } from "./JobRow";
import { useMayPhotograph } from "./JobPhoto";
import { JobDays, JobsByDay } from "./JobsByDay";
import { PackHeader } from "./PackHeader";

/** Jobs that still need pallets, by the day they leave. One tap chooses. */
export function ChooseJob({
  warehouseId,
  onChoose,
  onFind,
  onPhoto,
}: {
  readonly warehouseId: string;
  readonly onChoose: (jobId: string) => void;
  readonly onFind: () => void;
  /** The job is not in the list: photograph its sheet. */
  readonly onPhoto: () => void;
}) {
  const t = useTranslations("PalletsFloor.pack");
  const tFind = useTranslations("PalletsFloor.find");
  const tPhoto = useTranslations("PalletsFloor.photo");
  const mayPhotograph = useMayPhotograph();
  return (
    <>
      <PackHeader title={t("chooseJob")}>
        {mayPhotograph ? (
          <IconButton label={tPhoto("open")} onClick={onPhoto}>
            <Camera aria-hidden="true" />
          </IconButton>
        ) : null}
        <IconButton label={tFind("open")} onClick={onFind}>
          <Printer aria-hidden="true" />
        </IconButton>
      </PackHeader>
      <Jobs
        warehouseId={warehouseId}
        onChoose={onChoose}
        onPhoto={mayPhotograph ? onPhoto : undefined}
      />
    </>
  );
}

function Jobs({
  warehouseId,
  onChoose,
  onPhoto,
}: Pick<Parameters<typeof ChooseJob>[0], "warehouseId" | "onChoose"> & {
  readonly onPhoto: (() => void) | undefined;
}) {
  const t = useTranslations("PalletsFloor.pack");
  const tPhoto = useTranslations("PalletsFloor.photo");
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
        <EmptyState
          title={t("nothingToPack")}
          action={
            onPhoto ? (
              <Button variant="ghost" onClick={onPhoto}>
                <Camera aria-hidden="true" />
                {tPhoto("open")}
              </Button>
            ) : undefined
          }
        />
      )}
      {packed.length ? (
        <Disclosure plain level={2} label={t("packed")} badge={packed.length}>
          <JobDays days={jobDays(packed, today)}>{row}</JobDays>
        </Disclosure>
      ) : null}
    </>
  );
}
