"use client";

import { useMutation } from "convex/react";
import { Check, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { optionClasses } from "@/components/ui/optionClasses";
import { Spinner } from "@/components/ui/spinner";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { cn } from "@/lib/utils";

import { MINUTES_PER_DAY } from "../../../../convex/model/hr/calendar";
import { MAX_PLAUSIBLE_MINUTES } from "../../../../convex/model/hr/schedule";
import {
  typedEnd,
  typedStart,
  typedTime,
} from "../../../../convex/model/hr/typedTime";
import type { DayDetail } from "../DayDetailView";
import { formatTime, parseTimeInput } from "../format";
import { HrInlineError, WriteFeedback } from "../HrShared";
import { minuteOf, shiftOf } from "../parts/dayLine";
import { useHrWrite } from "../useHrWrite";
import type { TeamLine } from "./types";

type Props = {
  readonly person: Pick<TeamLine["person"], "employeeId" | "name">;
  readonly day: Pick<TeamLine["day"], "date" | "plan">;
  readonly timezone: string;
  readonly onClose: () => void;
  readonly onFixed: () => void;
};

/**
 * Adds the time a day misses, in its own row. The row knows no revision, so
 * the day is read first and the change is sent against what was read.
 */
export function TimeFix(props: Props) {
  const outcome = useHrQuery(
    hrRefs.reviewDayDetail,
    { employeeId: props.person.employeeId, businessDate: props.day.date },
    false,
  );
  if (outcome === undefined)
    return (
      <p className="flex min-h-button items-center">
        <Spinner />
      </p>
    );
  if (!outcome.ok || !outcome.value.ok)
    return (
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <HrInlineError
            code={
              outcome.ok && !outcome.value.ok
                ? outcome.value.code
                : "PERMISSION_DENIED"
            }
          />
        </div>
        <CloseFix onClose={props.onClose} />
      </div>
    );
  return <TimeFixForm {...props} detail={outcome.value.detail} />;
}

function CloseFix({
  onClose,
  disabled = false,
}: {
  readonly onClose: () => void;
  readonly disabled?: boolean;
}) {
  const t = useTranslations("Hr.form");
  return (
    <IconButton label={t("cancel")} disabled={disabled} onClick={onClose}>
      <X />
    </IconButton>
  );
}

/** Two reasons that cover most days, and one that is no work at all. */
const REASONS = ["forgot", "broken", "absent"] as const;
type Reason = (typeof REASONS)[number];

function TimeFixForm({
  person,
  day,
  timezone,
  onClose,
  onFixed,
  detail,
}: Props & { readonly detail: DayDetail }) {
  const t = useTranslations("Hr.team.fix");
  const form = useTranslations("Hr.form");
  const id = useId();
  const dispose = useMutation(hrRefs.disposeDay);
  const plan = shiftOf(day);
  const startAt = detail.originalStartAt;
  const planned = { start: plan?.startTime ?? "", end: plan?.endTime ?? "" };
  // The day as it was read; a newer one needs the person's own yes.
  const [revision, setRevision] = useState(detail.revision);
  const [start, setStart] = useState(planned.start);
  const [end, setEnd] = useState(planned.end);
  const [picked, setPicked] = useState<Reason>();
  const [other, setOther] = useState("");
  const [error, setError] = useState<{ time?: string; reason?: string }>({});
  const otherField = useRef<HTMLInputElement>(null);
  const write = useHrWrite(
    `dispose:${person.employeeId}:${day.date}:${revision}`,
  );
  const absent = picked === "absent" && other.trim() === "";
  const reason =
    other.trim() || (picked === undefined ? "" : t(`reasons.${picked}`));
  const ready = reason.length >= 3;
  const changed = detail.revision !== revision && !write.locked;
  const held =
    write.state.kind !== "SAVED" &&
    (picked !== undefined ||
      other.trim() !== "" ||
      start !== planned.start ||
      end !== planned.end);
  const draft = useDraftGuard(held, onClose, write.pending);

  const settle = (result: { readonly kind: string }) => {
    if (result.kind !== "SAVED") return;
    draft.settle();
    onFixed();
  };
  const at = (instant: number) => minuteOf(instant, day.date, timezone);
  const typed = parseTimeInput(start);
  const from =
    startAt !== undefined
      ? at(startAt)
      : typed === null
        ? null
        : typedStart(
            typed,
            plan && { from: at(plan.startAt), to: at(plan.endAt) },
          );
  const last = parseTimeInput(end);
  const to = from === null || last === null ? null : typedEnd(last, from);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (write.locked || changed) return;
    const next = {
      ...(!absent && (from === null || to === null)
        ? { time: form("timeInvalid") }
        : !absent &&
            from !== null &&
            to !== null &&
            to - from > MAX_PLAUSIBLE_MINUTES
          ? { time: t("tooLong") }
          : {}),
      ...(ready ? {} : { reason: form("reasonRequired") }),
    };
    setError(next);
    if (next.reason !== undefined && next.time === undefined)
      otherField.current?.focus();
    if (next.time !== undefined || next.reason !== undefined) return;
    settle(
      await write.submit((requestId) =>
        dispose({
          requestId,
          employeeId: person.employeeId,
          businessDate: day.date,
          expectedRevision: revision,
          ...(absent || from === null || to === null
            ? { disposition: "ABSENT" as const }
            : {
                disposition: "WORKED" as const,
                ...(startAt === undefined ? { start: typedTime(from) } : {}),
                end: typedTime(to),
              }),
          reason,
        }),
      ),
    );
  };

  const timeField = (
    label: string,
    value: string,
    change: (value: string) => void,
  ) => (
    <Input
      type="time"
      step={60}
      aria-label={label}
      aria-invalid={error.time !== undefined || undefined}
      aria-describedby={error.time ? `${id}-time` : undefined}
      value={value}
      disabled={write.locked}
      onChange={(event) => change(event.target.value)}
      className="min-h-9 w-[6.75rem] px-2 py-1 tabular-nums dense:w-24"
    />
  );
  return (
    <form
      onSubmit={(event) => void send(event)}
      noValidate
      aria-label={t("title", { name: person.name })}
      className="space-y-2 pb-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {absent ? null : (
          <span className="flex items-center gap-2 text-sm font-medium tabular-nums">
            {startAt === undefined
              ? timeField(t("start"), start, setStart)
              : formatTime(startAt, "en", timezone)}
            <span aria-hidden="true">–</span>
            {timeField(t("end"), end, setEnd)}
            {to !== null && to >= MINUTES_PER_DAY ? (
              <span className="text-xs font-semibold text-warning">
                {t("nextDay")}
              </span>
            ) : null}
          </span>
        )}
        <span
          role="group"
          aria-label={t("reason")}
          className="flex flex-wrap gap-2"
        >
          {REASONS.map((value) =>
            value === "absent" && startAt !== undefined ? null : (
              <button
                key={value}
                type="button"
                aria-pressed={picked === value}
                disabled={write.locked}
                onClick={() => {
                  setPicked(picked === value ? undefined : value);
                  setOther("");
                  setError({});
                }}
                className={cn(
                  "relative min-h-9 rounded-full border px-3 text-sm focus-ring after:absolute after:inset-x-0 after:-inset-y-1 dense:min-h-control dense:after:hidden",
                  optionClasses(picked === value),
                )}
              >
                {t(`reasons.${value}`)}
              </button>
            ),
          )}
        </span>
        <div className="flex min-w-64 flex-1 items-center gap-1">
          <Input
            ref={otherField}
            aria-label={t("other")}
            aria-invalid={error.reason !== undefined || undefined}
            aria-describedby={error.reason ? `${id}-reason` : undefined}
            placeholder={t("other")}
            value={other}
            maxLength={300}
            disabled={write.locked}
            onChange={(event) => {
              setOther(event.target.value);
              setPicked(undefined);
            }}
            className="min-h-9 flex-1 py-1"
          />
          <CloseFix onClose={onClose} disabled={write.locked} />
          <IconButton
            type="submit"
            label={t("save")}
            pending={write.pending}
            aria-disabled={!ready || changed || undefined}
          >
            <Check className={ready ? "text-success" : undefined} />
          </IconButton>
        </div>
      </div>
      {error.time ? (
        <p id={`${id}-time`} role="alert" className="text-sm text-danger">
          {error.time}
        </p>
      ) : null}
      {error.reason && !ready ? (
        <p id={`${id}-reason`} role="alert" className="text-sm text-danger">
          {error.reason}
        </p>
      ) : null}
      {changed ? (
        <Notice
          tone="warning"
          role="alert"
          title={form("recordChanged")}
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => setRevision(detail.revision)}
            >
              {form("recordChangedUse")}
            </Button>
          }
        />
      ) : (
        <WriteFeedback
          state={write.state}
          saved={null}
          onRetry={() => void write.retry().then(settle)}
        />
      )}
    </form>
  );
}
