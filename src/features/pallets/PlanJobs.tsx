"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useStockCommand } from "@/features/storageKit";
import { useQuery } from "@/lib/convex/react";
import { planRefs, type JobToPlan } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import type { TruckSize } from "../../../convex/model/stock/trucks";
import { CustomerSign } from "./CustomerSign";
import { jobDays } from "./jobDays";
import { JobsByDay } from "./JobsByDay";
import { withJobs } from "./plannedStops";
import { useDayWords } from "./useDayWords";

type Save = Parameters<
  ReturnType<typeof useStockCommand<typeof planRefs.save>>["run"]
>[0];
const palletsIn = (jobs: readonly JobToPlan[]) =>
  jobs.reduce((sum, { pallets }) => sum + pallets, 0);

/** The smallest truck that takes them, or the largest there is. */
function sizeFor(sizes: readonly TruckSize[], pallets: number) {
  const bySize = [...sizes].sort((a, b) => a.pallets - b.pallets);
  return bySize.find((size) => size.pallets >= pallets) ?? bySize.at(-1);
}

/** A new truck starts with its jobs. It leaves on the first day one of them does. */
export function PlanJobs({
  warehouseId,
  buildingId,
  sizes,
  today,
  onDone,
}: {
  readonly warehouseId: string;
  readonly buildingId: Save["buildingId"];
  readonly sizes: readonly TruckSize[];
  readonly today: string;
  readonly onDone: (truckId: string) => void;
}) {
  const save = useStockCommand(planRefs.save);
  return (
    <ChooseJobs
      warehouseId={warehouseId}
      today={today}
      busy={save.busy}
      problem={save.failure?.message}
      onPut={(jobs) => {
        const [day = today] = jobs.map((job) => job.day).sort();
        const size = sizeFor(sizes, palletsIn(jobs));
        save.run(
          {
            warehouseId: warehouseId as Save["warehouseId"],
            buildingId,
            set: {
              leavesOn: day < today ? today : day,
              ...(size ? { sizeId: size.id } : {}),
              stops: withJobs([], jobs).map((stop) => ({
                ...stop,
                jobs: [...stop.jobs],
              })),
            },
          },
          ({ documentId }) => save.complete(() => onDone(documentId)),
        );
      }}
    />
  );
}

/** The open jobs by the day they leave. Those that are tapped go together. */
export function ChooseJobs({
  warehouseId,
  truckId,
  today,
  busy = false,
  problem,
  onPut,
}: {
  readonly warehouseId: string;
  /** Left out for a truck that is not there yet. */
  readonly truckId?: string;
  readonly today: string;
  readonly busy?: boolean;
  readonly problem?: string | undefined;
  /** In the order in which they were tapped. */
  readonly onPut: (jobs: readonly JobToPlan[]) => void;
}) {
  const t = useTranslations("PalletsOffice.plan");
  const answer = useQuery(planRefs.jobs, {
    warehouseId,
    today,
    ...(truckId === undefined ? {} : { shipmentId: truckId }),
  });
  const [chosen, setChosen] = useState<readonly string[]>([]);
  /** What was put on the truck. It is no draft any more, unless that failed. */
  const [put, setPut] = useState<readonly JobToPlan[]>();
  useNavigationDraft({
    dirty: chosen.length > 0 && (!put || problem !== undefined),
    pending: busy,
    discard: () => setChosen([]),
  });
  // Only then may the page step back: earlier it would ask whether to discard.
  const sent = useRef<typeof put>(undefined);
  useEffect(() => {
    if (!put || sent.current === put) return;
    sent.current = put;
    onPut(put);
  }, [put, onPut]);
  const jobs = answer?.ok ? answer.value.jobs : [];
  // One that somebody else planned meanwhile does not go along.
  const going = chosen.flatMap(
    (id) => jobs.find((job) => job.id === id && job.pallets > 0) ?? [],
  );
  const pallets = palletsIn(going);
  return (
    <>
      <PageHeader
        compact
        title={t("addTitle")}
        meta={pallets ? t("chosen", { count: pallets }) : undefined}
        backFallbackHref={ROUTES.palletPlan}
      />
      {!answer?.ok ? (
        <LedgerPanelStatus
          state={
            answer
              ? { kind: "DENIED", requestId: answer.requestId }
              : { kind: "LOADING" }
          }
          label={t("loading")}
        />
      ) : jobs.length ? (
        <JobsByDay
          days={jobDays(
            jobs.map((job) => ({
              ...job,
              status: "OPEN" as const,
              deliveryOn: job.day,
            })),
            today,
          )}
        >
          {(job) => (
            <OneJob
              key={job.id}
              job={job}
              disabled={busy}
              checked={going.some(({ id }) => id === job.id)}
              onChange={(on) =>
                setChosen((now) => [
                  ...now.filter((id) => id !== job.id),
                  ...(on ? [job.id] : []),
                ])
              }
            />
          )}
        </JobsByDay>
      ) : (
        <EmptyState title={t("noJobs")} />
      )}
      {answer?.ok && answer.value.more ? (
        <Notice tone="warning" title={t("cut")} />
      ) : null}
      {jobs.length ? (
        <StickyActionBar placement="responsive">
          <div className="grid gap-2">
            <ErrorNotice message={problem ?? null} />
            <Button
              className="h-14 w-full text-lg"
              pending={busy}
              disabled={!going.length}
              onClick={() => setPut(going)}
            >
              {t("put", { count: going.length })}
            </Button>
          </div>
        </StickyActionBar>
      ) : null}
    </>
  );
}

function OneJob({
  job: { number, customer, product, pallets, here, truck },
  checked,
  disabled,
  onChange,
}: {
  readonly job: JobToPlan;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (on: boolean) => void;
}) {
  const t = useTranslations("PalletsOffice.plan");
  const { short } = useDayWords();
  const none = pallets === 0;
  return (
    <li>
      <label
        className={cn(
          "flex min-h-14 items-center gap-2 px-1 py-2 has-focus-visible:outline-2 has-focus-visible:outline-ring sm:gap-3",
          none
            ? "text-muted"
            : "cursor-pointer hover:bg-raised has-checked:bg-selected",
        )}
      >
        <CheckboxControl
          className="size-4.5"
          checked={checked}
          disabled={disabled || none}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm leading-5 font-semibold wrap-anywhere">
            {customer.name}
          </span>
          <span className="line-clamp-2 text-xs leading-4 wrap-anywhere text-muted">
            {`${product.name} · ${number}`}
          </span>
          {truck ? (
            <span className="block text-xs leading-4 text-muted">
              {t("onTruck", { no: truck.no ?? 0, day: short(truck.day) })}
            </span>
          ) : null}
        </span>
        <span className="shrink-0 text-right text-sm tabular-nums">
          {none ? null : (
            <span className="block font-medium">
              {t("stopPallets", { count: pallets })}
            </span>
          )}
          {!none && here < pallets ? (
            <span className="block text-xs text-muted">
              {t("packed", { here, all: pallets })}
            </span>
          ) : null}
        </span>
        <CustomerSign customer={customer} size={24} />
      </label>
    </li>
  );
}
