"use client";

import { Plus, Route, Settings, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { valueOf } from "@/features/storageKit";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import { packJobRefs, type PackJob } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { DayRows } from "./DayRows";
import { ClosedJobs } from "./ClosedJobs";
import { BlocksLegend } from "./JobBlocks";
import { isPast, jobDays } from "./jobDays";
import { JobFormDialog } from "./JobForm";
import { JobsByDay } from "./JobsByDay";
import { JobRow, LoadingJobs } from "./JobRow";
import { OpenJob } from "./OpenJob";
import { useSaidBar } from "./SaidBar";
import { RoadEntry } from "./RoadRows";
import { FillingTrucks, useTrucks } from "./TruckRows";
import { useJobActions, useOldStickers, type Said } from "./useJobActions";
import { useJobInAddress } from "./useJobInAddress";

/** The form that is open: a new job, or the job as it was when it opened. */
type Form = { readonly job: PackJob | undefined } | null;

/** Every job on pallets by the day it leaves. The office adds them here. */
export function JobsScreen() {
  const t = useTranslations("PalletsOffice");
  const mayPlan = useCan("stock", "planWork");
  const mayLoad = useCan("stock", "handleGoods");
  const maySet = useCan("stock", "changePlaces");
  const [form, setForm] = useState<Form>(null);
  return (
    <PageContainer size="wide">
      <PageHeader title={t("title")} backFallbackHref={null}>
        {mayLoad ? (
          <IconButton asChild label={t("load")}>
            <Link href={ROUTES.palletLoading}>
              <Truck aria-hidden="true" />
            </Link>
          </IconButton>
        ) : null}
        {mayPlan ? (
          <IconButton
            label={t("add")}
            onClick={() => setForm({ job: undefined })}
          >
            <Plus aria-hidden="true" />
          </IconButton>
        ) : null}
        {maySet ? (
          <IconButton asChild label={t("settings.title")}>
            <Link href={ROUTES.palletSettings}>
              <Settings aria-hidden="true" />
            </Link>
          </IconButton>
        ) : null}
      </PageHeader>
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => (
          <Jobs
            key={warehouseId}
            warehouseId={warehouseId}
            mayPlan={mayPlan}
            form={form}
            onForm={setForm}
          />
        )}
      </QueryGate>
    </PageContainer>
  );
}

function Jobs({
  warehouseId,
  mayPlan,
  form,
  onForm,
}: {
  readonly warehouseId: string;
  readonly mayPlan: boolean;
  readonly form: Form;
  readonly onForm: (form: Form) => void;
}) {
  const t = useTranslations("PalletsOffice");
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const answer = useQuery(packJobRefs.list, { warehouseId, status: "OPEN" });
  const trucks = useTrucks(warehouseId, today);
  const [openId, setOpenId] = useJobInAddress();
  // Somebody comes to the open job from a link or the form: a new number
  // each time. None when they tapped the row open where they saw it.
  const [arrival, setArrival] = useState<number | undefined>(0);
  const arriving = useRef(false);
  const [said, setSaid] = useState<Said | null>(null);
  const { origin, footer } = useSaidBar({ warehouseId, said, say: setSaid });
  const actions = useJobActions(warehouseId, setSaid, () => setOpenId(null));
  const oldStickers = useOldStickers();
  // The words stay in the form while it closes.
  const [last, setLast] = useState<Form>(null);
  if (form && form !== last) setLast(form);
  if (answer && !answer.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: answer.requestId }}
      />
    );
  if (!answer || today === undefined)
    return <LoadingJobs label={t("loading")} />;
  const { items: jobs, more } = answer.value;
  const show = (jobId: string) => {
    arriving.current = true;
    setArrival((last = 0) => last + 1);
    setOpenId(jobId);
  };
  const under = (job: PackJob) => (
    <OpenJob
      warehouseId={warehouseId}
      job={job}
      today={today}
      actions={mayPlan ? actions : undefined}
      onChange={(changed) => onForm({ job: changed })}
    />
  );
  const row = (job: PackJob) => (
    <JobRow
      key={job.id}
      job={job}
      open={openId === job.id}
      arrival={arrival}
      onOpenChange={(open) => {
        setArrival(undefined);
        setOpenId(open ? job.id : null);
      }}
    >
      {under(job)}
    </JobRow>
  );
  return (
    <>
      <DayRows warehouseId={warehouseId} onLate={show} />
      {mayPlan && trucks && trucks.planning !== "off" ? (
        <RowList flush>
          <ListRow
            href={ROUTES.palletPlan}
            leading={
              <Route aria-hidden="true" className="size-5 shrink-0 text-link" />
            }
            title={t("plan.link")}
            value={trucks.planned.length || null}
          />
        </RowList>
      ) : null}
      <FillingTrucks
        trucks={trucks?.filling ?? []}
        more={trucks?.moreFilling}
        today={today}
      />
      <RoadEntry warehouseId={warehouseId} />
      {openId && !jobs.some((job) => job.id === openId) ? (
        <LinkedJob warehouseId={warehouseId} jobId={openId}>
          {row}
        </LinkedJob>
      ) : null}
      {jobs.length ? (
        <JobsByDay
          days={jobDays(jobs, today)}
          origin={
            origin ? { ...origin, late: isPast(origin.day, today) } : undefined
          }
          moved={
            said?.moved
              ? { ...said.moved, fromLate: isPast(said.moved.from, today) }
              : undefined
          }
        >
          {row}
        </JobsByDay>
      ) : (
        <EmptyState
          title={t("none")}
          action={
            mayPlan ? (
              <Button onClick={() => onForm({ job: undefined })}>
                <Plus aria-hidden="true" />
                {t("add")}
              </Button>
            ) : undefined
          }
        />
      )}
      {more ? (
        <Notice tone="warning" title={t("cut", { count: jobs.length })} />
      ) : null}
      <ClosedJobs warehouseId={warehouseId}>{under}</ClosedJobs>
      <BlocksLegend />
      <JobFormDialog
        open={form !== null}
        warehouseId={warehouseId}
        job={(form ?? last)?.job}
        onClose={() => onForm(null)}
        onCloseAutoFocus={(event) => {
          // The job that is shown has the focus, not the button of the form.
          if (arriving.current) event.preventDefault();
          arriving.current = false;
        }}
        onDone={(jobId, { number, deliveryOn }, all) => {
          const was = last?.job;
          if (!was) show(jobId);
          setSaid({
            text: was
              ? (all
                  ? t("changedAll", { numbers: all.numbers })
                  : t("changed", { number })) + oldStickers(was, deliveryOn)
              : t("added", { number }),
            ...(was && was.deliveryOn !== deliveryOn
              ? {
                  moved: {
                    from: was.deliveryOn,
                    to: deliveryOn,
                    rev: all?.undo?.rev ?? was.rev + 1,
                  },
                }
              : {}),
            ...(all?.undo ? { undo: all.undo } : {}),
          });
        }}
        onOpenJob={show}
      />
      {footer}
    </>
  );
}

/** The job of a link that is not in the list: it is closed by now. */
function LinkedJob({
  warehouseId,
  jobId,
  children,
}: {
  readonly warehouseId: string;
  readonly jobId: string;
  readonly children: (job: PackJob) => ReactNode;
}) {
  const t = useTranslations("PalletsOffice");
  const job = valueOf(useQuery(packJobRefs.get, { warehouseId, jobId }));
  if (job === undefined) return null;
  return job ? (
    <RowList flush>{children(job)}</RowList>
  ) : (
    <Notice title={t("gone")} />
  );
}
