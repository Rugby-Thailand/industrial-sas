"use client";

import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { QueryGate } from "@/components/system/QueryGate";
import { PageContainer } from "@/components/ui/PageContainer";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { ChooseJob } from "./ChooseJob";
import { FindSticker } from "./FindSticker";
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
    const list = new URLSearchParams(window.location.search).has("pick");
    if (opening.current && !list && jobId === null && choice.jobId !== null)
      setJobId(choice.jobId);
    opening.current = false;
  }, [jobId, choice.jobId, setJobId]);
  const [finding, setFinding] = useState(false);
  const step = useWorkflowStep("find", "pallet-find", finding, () =>
    setFinding(false),
  );
  const find = () => {
    setFinding(true);
    step.enter();
  };
  if (finding) return <FindSticker warehouseId={warehouseId} />;
  return jobId === null ? (
    <ChooseJob
      warehouseId={warehouseId}
      onFind={find}
      onChoose={(next) => setJobId(next, true)}
    />
  ) : (
    <PackingBay
      key={jobId}
      warehouseId={warehouseId}
      jobId={jobId}
      buildingId={choice.buildingId}
      remember={remember}
      forget={forget}
      onOtherJob={() => setJobId(null, true)}
      onFind={find}
    />
  );
}
