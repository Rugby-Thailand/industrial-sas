"use client";

import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { QueryGate } from "@/components/system/QueryGate";
import { PageContainer } from "@/components/ui/PageContainer";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { inPageAddress } from "@/lib/browser/pageAddress";
import { ChooseJob } from "./ChooseJob";
import { FindSticker } from "./FindSticker";
import { JobPhoto } from "./JobPhoto";
import { PackHeader } from "./PackHeader";
import { PackingBay } from "./PackingBay";
import { useJobInAddress } from "./useJobInAddress";
import { usePackChoice } from "./usePackChoice";

/** The packer's phone: choose a job once, then tap Full for every pallet. */
export function PackScreen() {
  const t = useTranslations("PalletsFloor.pack");
  const { readiness, selectedWarehouseId } = useWorkspace();
  const ready =
    readiness.kind === "READY_TO_QUERY" && selectedWarehouseId !== undefined;
  return (
    <PageContainer size="compact" actionInset="responsive">
      {/* Once there is a job, the page is named after its product. */}
      {ready ? null : <PackHeader title={t("title")} />}
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => <Pack key={warehouseId} warehouseId={warehouseId} />}
      </QueryGate>
    </PageContainer>
  );
}

function Pack({ warehouseId }: { readonly warehouseId: string }) {
  const [jobId, setJobId] = useJobInAddress();
  const [choice, remember, forget] = usePackChoice(warehouseId);
  // The job this device packed last is chosen again, only when the page opens.
  const opening = useRef(true);
  useLayoutEffect(() => {
    // Somebody who came for the list of jobs is shown the list.
    const list = inPageAddress("pick") !== null;
    // A link names its job, whatever this device packed last.
    const linked = inPageAddress("job") !== null;
    if (opening.current && !list && !linked && choice.jobId !== null)
      setJobId(choice.jobId);
    opening.current = false;
  }, [choice.jobId, setJobId]);
  const [finding, setFinding] = useState(false);
  const step = useWorkflowStep("find", "pallet-find", finding, () =>
    setFinding(false),
  );
  const find = () => {
    setFinding(true);
    step.enter();
  };
  const [taking, setTaking] = useState(false);
  const photo = useWorkflowStep("photo", "pallet-photo", taking, () =>
    setTaking(false),
  );
  // Added from a photo a moment ago: whoever did it can take it back.
  const [added, setAdded] = useState<string>();
  if (finding) return <FindSticker warehouseId={warehouseId} />;
  if (taking)
    return (
      <Photograph
        warehouseId={warehouseId}
        // Leaving is a step back, then the job of the sheet opens.
        onJob={(next, isNew) =>
          photo.complete(() => {
            if (isNew) setAdded(next);
            setJobId(next, true);
          })
        }
      />
    );
  return jobId === null ? (
    <ChooseJob
      warehouseId={warehouseId}
      onFind={find}
      onPhoto={() => {
        setTaking(true);
        photo.enter();
      }}
      onChoose={(next) => setJobId(next, true)}
    />
  ) : (
    <PackingBay
      key={jobId}
      warehouseId={warehouseId}
      jobId={jobId}
      added={jobId === added}
      buildingId={choice.buildingId}
      remember={remember}
      forget={forget}
      onOtherJob={() => setJobId(null, true)}
      onFind={find}
    />
  );
}

function Photograph({
  warehouseId,
  onJob,
}: {
  readonly warehouseId: string;
  readonly onJob: (jobId: string, isNew: boolean) => void;
}) {
  const t = useTranslations("PalletsFloor.photo");
  const [saving, setSaving] = useState(false);
  return (
    <>
      <PackHeader title={t("title")} />
      <JobPhoto
        warehouseId={warehouseId}
        saving={saving}
        onSaving={setSaving}
        onDone={(jobId) => onJob(jobId, true)}
        onOpenJob={(jobId) => onJob(jobId, false)}
        bar="responsive"
      />
    </>
  );
}
