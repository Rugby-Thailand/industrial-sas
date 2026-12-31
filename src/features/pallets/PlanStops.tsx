"use client";

import { ArrowUp, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { NumberBox } from "@/features/storageKit";
import type { PlannedStop } from "@/lib/convex/stockApi";
import { oneEarlier } from "../../../convex/model/stock/truckPlan";
import { asSaved, type SavedStops } from "./plannedStops";
import { StopMark } from "./StopMark";
import { useDayWords } from "./useDayWords";

type PlannedJob = PlannedStop["jobs"][number];

/**
 * The stops in the order the truck visits them. One arrow each moves a stop
 * forward; a stop opens its jobs.
 */
export function PlanStops({
  stops,
  day,
  onChange,
}: {
  readonly stops: readonly PlannedStop[];
  /** The day of the truck: only another one is written at a job. */
  readonly day: string;
  /** Left out for somebody who may not plan. */
  readonly onChange?: ((stops: SavedStops) => void) | undefined;
}) {
  const t = useTranslations("PalletsOffice.plan");
  const tPlan = useTranslations("PalletsFloor.plan");
  const [open, setOpen] = useState<string>();
  /** Read out, since the rows only trade places. */
  const [said, setSaid] = useState("");
  const jobsOf = (customerId: string, jobs: readonly PlannedJob[]) =>
    onChange?.(
      asSaved(
        stops.flatMap((stop) =>
          stop.customer.id !== customerId
            ? [stop]
            : jobs.length
              ? [{ ...stop, jobs: [...jobs] }]
              : [],
        ),
      ),
    );
  return (
    <>
      <RowList flush aria-label={t("stopList")}>
        {stops.map(({ customer, pallets, on, jobs }, i) => {
          const expanded = open === customer.id;
          const sum = (key: "coming" | "held" | "elsewhere") =>
            jobs.reduce((all, job) => all + job[key], 0);
          return (
            <ListRow
              key={customer.id}
              leading={<StopMark stop={i + 1} customer={customer} />}
              title={
                <>
                  <span className="sr-only">
                    {`${tPlan("stop", { stop: i + 1 })},`}
                  </span>{" "}
                  {customer.name}
                </>
              }
              facts={[
                ...(on ? [t("onIt", { on })] : []),
                ...(sum("coming")
                  ? [t("toPack", { count: sum("coming") })]
                  : []),
                ...(sum("held") ? [t("held", { count: sum("held") })] : []),
                ...(sum("elsewhere")
                  ? [t("elsewhere", { count: sum("elsewhere") })]
                  : []),
              ].join(" · ")}
              value={t("stopPallets", { count: pallets })}
              expanded={expanded}
              onOpen={() => setOpen(expanded ? undefined : customer.id)}
              actions={
                onChange ? (
                  i ? (
                    <IconButton
                      label={t("earlier", { customer: customer.name })}
                      onClick={(event) => {
                        // The first stop has no arrow that could keep the focus.
                        if (i === 1)
                          event.currentTarget
                            .closest("li")
                            ?.querySelector("button")
                            ?.focus();
                        setSaid(
                          `${customer.name}, ${tPlan("stop", { stop: i })}`,
                        );
                        onChange(asSaved(oneEarlier(stops, i)));
                      }}
                    >
                      <ArrowUp aria-hidden="true" />
                    </IconButton>
                  ) : (
                    <span className="w-11 dense:w-9" />
                  )
                ) : null
              }
              footer={
                expanded ? (
                  <ul className="divide-y divide-border border-t border-border pl-3">
                    {jobs.map((job) => (
                      <OneJob
                        key={job.id}
                        job={job}
                        day={day}
                        onPallets={
                          onChange
                            ? (count) =>
                                jobsOf(
                                  customer.id,
                                  jobs.map((one) =>
                                    one.id === job.id
                                      ? {
                                          ...one,
                                          // All of it is "the rest", also when
                                          // more is ordered later.
                                          fixed:
                                            count >= one.most ? null : count,
                                        }
                                      : one,
                                  ),
                                )
                            : undefined
                        }
                        onRemove={() =>
                          jobsOf(
                            customer.id,
                            jobs.filter(({ id }) => id !== job.id),
                          )
                        }
                      />
                    ))}
                  </ul>
                ) : null
              }
            />
          );
        })}
      </RowList>
      <p role="status" className="sr-only">
        {said}
      </p>
    </>
  );
}

function OneJob({
  job,
  day,
  onPallets,
  onRemove,
}: {
  readonly job: PlannedJob;
  readonly day: string;
  readonly onPallets: ((count: number) => void) | undefined;
  readonly onRemove: () => void;
}) {
  const t = useTranslations("PalletsOffice.plan");
  const tJobs = useTranslations("PalletsFloor.jobs");
  const { short } = useDayWords();
  const { number, product, pallets, most, coming, held, elsewhere, late } = job;
  const facts = [
    number,
    ...(job.day === day
      ? []
      : job.day === null
        ? [tJobs("noDay")]
        : [late ? t("late", { day: short(job.day) }) : short(job.day)]),
    ...(pallets < most ? [t("some", { pallets, most })] : []),
    ...(coming ? [t("toPack", { count: coming })] : []),
    ...(held ? [t("held", { count: held })] : []),
    ...(elsewhere ? [t("elsewhere", { count: elsewhere })] : []),
  ].join(" · ");
  return (
    <li className="flex items-center gap-x-1.5 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-5 wrap-anywhere">
          {product.name}
        </span>
        <span className="block text-xs leading-4 text-muted">{facts}</span>
      </span>
      {onPallets && most > 1 ? (
        <NumberBox
          steps
          labelHidden
          label={`${number}, ${t("stopPallets", { count: pallets })}`}
          value={pallets}
          min={1}
          max={most}
          className="w-32 shrink-0"
          onChange={(count) => {
            if (count !== null && count >= 1 && count <= most) onPallets(count);
          }}
        />
      ) : (
        <span className="text-sm tabular-nums">
          {t("stopPallets", { count: pallets })}
        </span>
      )}
      {onPallets ? (
        <IconButton label={t("remove", { job: number })} onClick={onRemove}>
          <X aria-hidden="true" />
        </IconButton>
      ) : null}
    </li>
  );
}
