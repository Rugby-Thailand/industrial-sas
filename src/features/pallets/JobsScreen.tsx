"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { CountBadge } from "@/components/ui/CountBadge";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { valueOf } from "@/features/storageKit";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { packJobRefs, type PackJob } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { ClosedJobs } from "./ClosedJobs";
import { BlocksLegend } from "./JobBlocks";
import { ALL, jobDays, LATE, tabOf, type JobDay } from "./jobDays";
import { JobFormDialog } from "./JobForm";
import { JobRow } from "./JobRow";
import { OpenJob } from "./OpenJob";
import { SaidBar } from "./SaidBar";
import { useDayWords } from "./useDayWords";
import { useJobActions, useOldStickers, type Said } from "./useJobActions";
import { useJobInAddress } from "./useJobInAddress";

/** The form that is open: a new job, or the job as it was when it opened. */
type Form = { readonly job: PackJob | undefined } | null;

/** Every job on pallets by the day it leaves. The office adds them here. */
export function JobsScreen() {
  const t = useTranslations("PalletsOffice");
  const mayPlan = useCan("stock", "planWork");
  const [form, setForm] = useState<Form>(null);
  return (
    <PageContainer size="wide">
      <PageHeader title={t("title")} backFallbackHref={ROUTES.storageMap}>
        {mayPlan ? (
          <IconButton
            label={t("add")}
            onClick={() => setForm({ job: undefined })}
          >
            <Plus aria-hidden="true" />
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
  const [openId, setOpenId] = useJobInAddress();
  // Somebody comes to the open job from a link or the form: a new number
  // each time. None when they tapped the row open where they saw it.
  const [arrival, setArrival] = useState<number | undefined>(0);
  const arriving = useRef(false);
  const [said, setSaid] = useState<Said | null>(null);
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
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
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
      {openId && !jobs.some((job) => job.id === openId) ? (
        <LinkedJob warehouseId={warehouseId} jobId={openId}>
          {row}
        </LinkedJob>
      ) : null}
      {jobs.length ? (
        <JobsByDay days={jobDays(jobs, today)}>{row}</JobsByDay>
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
        onDone={(jobId, { number, deliveryOn }) => {
          const was = last?.job;
          if (!was) show(jobId);
          setSaid({
            text: was
              ? t("changed", { number }) + oldStickers(was, deliveryOn)
              : t("added", { number }),
          });
        }}
        onOpenJob={show}
      />
      <SaidBar warehouseId={warehouseId} said={said} say={setSaid} />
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

function JobsByDay({
  days,
  children,
}: {
  readonly days: readonly JobDay<PackJob>[];
  readonly children: (job: PackJob) => ReactNode;
}) {
  const t = useTranslations("PalletsOffice");
  const id = useId();
  const { short } = useDayWords();
  const [chosen, setChosen] = useState(ALL);
  const counts = new Map<string, number>();
  for (const day of days)
    counts.set(tabOf(day), (counts.get(tabOf(day)) ?? 0) + day.jobs.length);
  // The last job of the day that was chosen has left.
  const value = counts.has(chosen) ? chosen : ALL;
  return (
    <>
      <TabList
        id={id}
        low
        onePanel
        label={t("days")}
        value={value}
        onValueChange={setChosen}
        tabs={[
          { value: ALL, label: t("all") },
          ...[...counts].map(([tab, count]) => ({
            value: tab,
            label:
              tab === LATE ? (
                <span className="text-danger">{t("late")}</span>
              ) : (
                short(tab)
              ),
            badge: (
              <CountBadge
                count={count}
                tone={tab === LATE ? "danger" : "neutral"}
                label={t("jobs", { count })}
              />
            ),
          })),
        ]}
      />
      <div {...tabPanelProps(id, value, { shared: true })}>
        {days
          .filter((day) => value === ALL || tabOf(day) === value)
          .map((day) => (
            <section
              key={day.day}
              aria-labelledby={`${id}-${day.day}`}
              className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-2 border-t border-border first:border-t-0 sm:grid-cols-[3.5rem_minmax(0,1fr)]"
            >
              <DayHead id={`${id}-${day.day}`} day={day} />
              <RowList flush>{day.jobs.map(children)}</RowList>
            </section>
          ))}
      </div>
    </>
  );
}

function DayHead({
  id,
  day: { day, late },
}: {
  readonly id: string;
  readonly day: JobDay<PackJob>;
}) {
  const t = useTranslations("PalletsOffice");
  const words = useDayWords();
  return (
    <h2
      id={id}
      aria-label={
        late ? t("lateSince", { day: words.full(day) }) : words.full(day)
      }
      className={cn(
        "sticky top-0 self-start pt-2 text-center",
        late ? "text-danger" : "text-text",
      )}
    >
      <span className="block text-xs leading-4 font-medium">
        {late ? t("late") : words.weekday(day)}
      </span>
      <span className="block text-xl leading-6 font-semibold tabular-nums">
        {words.date(day)}
      </span>
      <span className="block text-xs leading-4 font-normal text-muted">
        {words.month(day)}
      </span>
    </h2>
  );
}
