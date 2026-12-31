"use client";

import {
  ArrowRight,
  Check,
  CircleCheck,
  LogIn,
  LogOut,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";

import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Notice } from "@/components/ui/Notice";
import { Spinner } from "@/components/ui/spinner";
import { TextLink } from "@/components/ui/TextLink";
import { cn } from "@/lib/utils";

import { WriteFeedback } from "../HrShared";
import {
  axisOf,
  dayMarks,
  minuteOf,
  shiftOf,
  type LineDay,
} from "../parts/dayLine";
import { shortDate } from "../parts/shortDate";
import { TimeBar } from "../parts/TimeBar";
import { useDayWords } from "../parts/useDayWords";
import { fixHref } from "../requests/look";
import { ProofCameras, ProofLine, ProofTrouble, refusalOf } from "./ProofParts";
import { useClock, type Clock, type LiveToday } from "./useClock";
import { useProof, type Proof } from "./useProof";

/** Somebody who has just clocked in and taps again did not mean to leave. */
const JUST_IN_MS = 60_000;

const ACTIONS: Readonly<
  Record<
    "CLOCK_IN" | "CLOCK_OUT",
    { readonly icon: LucideIcon; readonly label: "clockIn" | "clockOut" }
  >
> = {
  CLOCK_IN: { icon: LogIn, label: "clockIn" },
  CLOCK_OUT: { icon: LogOut, label: "clockOut" },
};

/** The day as the line of time draws it. */
const lineOf = (today: LiveToday): LineDay => ({
  date: today.businessDate,
  chips: today.state === "CLOCKED_IN" ? ["WORKING"] : [],
  plan: today.plan,
  startAt: today.clockInAt ?? null,
  endAt: today.clockOutAt ?? null,
});

/**
 * Still clocked in from an earlier day with no shift to say when it ends:
 * more likely forgotten than worked through the night.
 */
const runsFromBefore = (today: LiveToday): boolean =>
  today.state === "CLOCKED_IN" &&
  today.clockInAt !== undefined &&
  today.expectedClockOutAt === undefined &&
  today.plan.kind !== "SCHEDULED" &&
  today.businessDate < today.today;

/** As long as the ring and the tick of a new punch move. */
const FRESH_MS = 550;

/** A name for the punch that was saved on this page a moment ago, else null. */
function useFreshPunch(saved: Clock["saved"]) {
  const key = saved ? `${saved.kind ?? ""}:${saved.occurredAt ?? ""}` : null;
  const [seen, setSeen] = useState(key);
  const [fresh, setFresh] = useState<string | null>(null);
  if (seen !== key) {
    setSeen(key);
    setFresh(key);
  }
  useEffect(() => {
    if (fresh === null) return;
    const timer = window.setTimeout(() => setFresh(null), FRESH_MS);
    return () => window.clearTimeout(timer);
  }, [fresh]);
  return fresh;
}

/**
 * The clock and what it knows about today. `big` is the page of somebody who
 * only has their own time: one large button, with the shift as the ring
 * around it. Everybody else gets a small one beside the day as a bar.
 */
export function ClockPanel({
  today,
  big,
  beside,
}: {
  readonly today: LiveToday;
  readonly big: boolean;
  /** What stands beside the large button where there is room. */
  readonly beside?: ReactNode;
}) {
  const t = useTranslations("Hr.today");
  const locale = useLocale();
  const clock = useClock(today);
  const proof = useProof(today, clock);
  const words = useDayWords(today.timezone);
  const freshPunch = useFreshPunch(clock.saved);
  /** The tap that waits for an answer, and whether it goes on with a code. */
  const [asking, setAsking] = useState<{ readonly scan: boolean } | null>(null);
  const end = today.expectedClockOutAt;
  const early = end !== undefined && end > today.now;
  const sinceBefore = runsFromBefore(today);
  const tap = (scan = false) => {
    if (
      clock.action === "CLOCK_OUT" &&
      !clock.unsettled &&
      (early ||
        sinceBefore ||
        (today.clockInAt !== undefined &&
          today.now - today.clockInAt < JUST_IN_MS))
    )
      setAsking({ scan });
    else void proof.start(scan);
  };
  const after = (
    <>
      <ProofLine
        clock={clock}
        proof={proof}
        centred={big}
        onScan={() => tap(true)}
      />
      <ProofTrouble today={today} clock={clock} proof={proof} centred={big} />
      <Outcome clock={clock} proof={proof} />
      <Remarks today={today} centred={big} />
    </>
  );
  return (
    <section
      aria-label={t("clock")}
      className="space-y-3"
      data-testid="hr-today-action"
    >
      {big ? (
        <div
          className={cn(
            "grid gap-x-10 gap-y-6",
            beside && "sm:grid-cols-[auto_minmax(0,1fr)]",
          )}
        >
          <div className="grid content-start justify-items-center gap-2 sm:max-w-60 sm:px-4">
            <BigButton
              today={today}
              clock={clock}
              proof={proof}
              freshPunch={freshPunch}
              onTap={() => tap()}
            />
            <State today={today} clock={clock} freshPunch={freshPunch} />
            {after}
          </div>
          {beside}
        </div>
      ) : (
        <>
          <SmallClock
            today={today}
            clock={clock}
            proof={proof}
            freshPunch={freshPunch}
            onTap={() => tap()}
          />
          {after}
        </>
      )}
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        title={
          early
            ? t("early", { time: words.time(end) })
            : sinceBefore
              ? t("sinceBefore", {
                  date: shortDate(today.businessDate, locale, {
                    weekday: true,
                  }),
                  time: words.time(today.clockInAt!),
                })
              : t("justIn")
        }
        cancelLabel={t("stay")}
        confirmLabel={t("clockOut")}
        pendingLabel={t("submitting")}
        onConfirm={() => {
          setAsking(null);
          void proof.start(asking?.scan);
        }}
        testId="hr-clock-early"
      />
      <ProofCameras proof={proof} />
    </section>
  );
}

function ButtonFace({
  clock,
  proof,
  labelled,
}: {
  readonly clock: Clock;
  readonly proof: Proof;
  readonly labelled: boolean;
}) {
  const t = useTranslations("Hr.today");
  const { icon: Icon, label } = ACTIONS[clock.action ?? "CLOCK_IN"];
  return (
    <>
      {clock.pending || proof.step !== null ? (
        <Spinner aria-hidden="true" className="size-6" />
      ) : (
        <Icon aria-hidden="true" className="size-6" />
      )}
      <span className={labelled ? undefined : "sr-only"}>
        {proof.step !== null
          ? t(`proof.step.${proof.step}`)
          : clock.pending
            ? t("submitting")
            : t(label)}
      </span>
    </>
  );
}

/** How much of the shift has passed, from 0 to 100; null without a shift. */
function shiftShare(today: LiveToday): number | null {
  const shift = shiftOf({ plan: today.plan });
  if (shift === null || today.state !== "CLOCKED_IN") return null;
  const end = Math.max(shift.endAt, today.expectedClockOutAt ?? 0);
  return Math.min(
    100,
    Math.max(
      0,
      ((today.now - shift.startAt) / Math.max(1, end - shift.startAt)) * 100,
    ),
  );
}

function BigButton({
  today,
  clock,
  proof,
  freshPunch,
  onTap,
}: {
  readonly today: LiveToday;
  readonly clock: Clock;
  readonly proof: Proof;
  readonly freshPunch: string | null;
  readonly onTap: () => void;
}) {
  const t = useTranslations("Hr.today");
  const share = shiftShare(today);
  const face =
    "absolute inset-[22px] grid place-content-center justify-items-center gap-1 rounded-full text-base leading-7 font-semibold";
  return (
    <div className="relative size-[176px]">
      <svg
        viewBox="0 0 100 100"
        aria-hidden="true"
        className="size-full -rotate-90"
        fill="none"
        strokeWidth="5"
      >
        <circle cx="50" cy="50" r="46" className="stroke-data-track" />
        {share !== null && share > 0 ? (
          <circle
            cx="50"
            cy="50"
            r="46"
            pathLength="100"
            strokeDasharray={share >= 100 ? undefined : `${share} 100`}
            className="stroke-data-1 forced-colors:stroke-[CanvasText]"
          />
        ) : null}
        {freshPunch ? (
          <circle
            key={freshPunch}
            className="clock-sweep hidden stroke-success"
            pathLength="1"
            strokeLinecap="round"
            cx="50"
            cy="50"
            r="46"
          />
        ) : null}
      </svg>
      {clock.action === undefined ? (
        <span
          className={cn(
            face,
            today.state === "CLOCKED_OUT"
              ? "bg-success-surface text-success"
              : "bg-raised text-muted",
          )}
        >
          {today.state === "CLOCKED_OUT" ? (
            <Check aria-hidden="true" className="size-6" />
          ) : null}
          {t(`state.${stateKey(today)}`)}
        </span>
      ) : (
        <button
          type="button"
          disabled={
            clock.locked || proof.step !== null || proof.blocked !== null
          }
          onClick={onTap}
          data-testid="hr-clock-action"
          className={cn(
            face,
            "cursor-pointer bg-primary text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-60",
          )}
        >
          <ButtonFace clock={clock} proof={proof} labelled />
        </button>
      )}
    </div>
  );
}

/** An earlier open day is named in its own line, so today is only not begun. */
const stateKey = ({ state, onLeave }: LiveToday) =>
  onLeave ? "ON_LEAVE" : state === "UNRESOLVED_OPEN" ? "NOT_CLOCKED_IN" : state;

/** What is recorded, in a few words beside the button. */
function State({
  today,
  clock,
  freshPunch,
}: {
  readonly today: LiveToday;
  readonly clock: Clock;
  readonly freshPunch: string | null;
}) {
  const t = useTranslations("Hr.today");
  const words = useDayWords(today.timezone);
  const { saved } = clock;
  const shift = shiftOf({ plan: today.plan });
  const holiday =
    "holidayName" in today.plan ? today.plan.holidayName : undefined;
  const recorded =
    saved?.occurredAt !== undefined
      ? t(saved.kind === "CLOCK_OUT" ? "savedOut" : "savedIn", {
          time: words.time(saved.occurredAt),
        })
      : today.clockInAt === undefined
        ? null
        : today.clockOutAt === undefined
          ? t("savedIn", { time: words.time(today.clockInAt) })
          : `${words.time(today.clockInAt)}–${words.time(today.clockOutAt)}`;
  return (
    <p
      role="status"
      className="flex min-w-0 items-center gap-1.5 text-sm leading-6 text-text"
      data-testid={saved ? "hr-clock-saved" : "hr-today-state"}
    >
      {recorded === null ? (
        <span className="text-muted">
          {shift === null
            ? (holiday ?? t(`state.${stateKey(today)}`))
            : `${shift.startTime}–${shift.endTime}`}
        </span>
      ) : (
        <>
          <CircleCheck
            aria-hidden="true"
            key={freshPunch ?? "still"}
            className={cn(
              "size-[18px] shrink-0 text-success",
              freshPunch && "clock-tick",
            )}
          />
          {recorded}
        </>
      )}
    </p>
  );
}

function SmallClock({
  today,
  clock,
  proof,
  freshPunch,
  onTap,
}: {
  readonly today: LiveToday;
  readonly clock: Clock;
  readonly proof: Proof;
  readonly freshPunch: string | null;
  readonly onTap: () => void;
}) {
  const t = useTranslations("Hr.today");
  const words = useDayWords(today.timezone);
  const day = lineOf(today);
  const marks = dayMarks(day, today.timezone, today.now);
  const shift = shiftOf(day);
  const waiting = today.clockInAt === undefined && clock.saved === null;
  const round = cn(
    "relative grid size-14 shrink-0 place-items-center rounded-full transition-colors",
    freshPunch && "clock-small",
  );
  return (
    <div className="flex items-center gap-3.5">
      {clock.action === undefined ? (
        <span
          aria-hidden="true"
          className={cn(
            round,
            today.state === "CLOCKED_OUT"
              ? "bg-success-surface text-success"
              : "bg-raised text-muted",
          )}
        >
          <Check className="size-6" />
        </span>
      ) : (
        <span className="flex shrink-0 flex-col items-center gap-1">
          <button
            type="button"
            disabled={
              clock.locked || proof.step !== null || proof.blocked !== null
            }
            onClick={onTap}
            data-testid="hr-clock-action"
            className={cn(
              round,
              "cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-60",
              clock.action === "CLOCK_IN"
                ? "bg-primary text-primary-foreground hover:bg-primary-hover"
                : "bg-accent-surface text-link hover:bg-selected",
            )}
          >
            <ButtonFace clock={clock} proof={proof} labelled={false} />
          </button>
          <span
            aria-hidden="true"
            className="text-xs leading-4 font-medium text-text"
          >
            {t(ACTIONS[clock.action].label)}
          </span>
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          {waiting && shift ? (
            <p
              role="status"
              className="text-sm leading-6 text-text"
              data-testid="hr-today-state"
            >
              {t(`state.${stateKey(today)}`)}
            </p>
          ) : (
            <State today={today} clock={clock} freshPunch={freshPunch} />
          )}
          {shift ? (
            <span className="text-sm leading-6 text-muted tabular-nums">
              {shift.startTime}–{shift.endTime}
            </span>
          ) : null}
        </div>
        {marks.length > 0 ? (
          <TimeBar
            marks={marks}
            axis={axisOf(marks)}
            now={minuteOf(today.now, today.businessDate, today.timezone)}
            label={words.exact(day)}
          />
        ) : null}
      </div>
    </div>
  );
}

/** What became of the last tap, when it did not simply work. */
function Outcome({
  clock,
  proof,
}: {
  readonly clock: Clock;
  readonly proof: Proof;
}) {
  const t = useTranslations("Hr.today");
  const locale = useLocale();
  if (clock.recovered?.businessDate !== undefined)
    return (
      <Notice
        tone="neutral"
        role="status"
        title={t("recoveredEarlier", {
          date: shortDate(clock.recovered.businessDate, locale, {
            weekday: true,
          }),
        })}
      />
    );
  // The button says that it is sending, and the line beside it what was saved.
  if (clock.saved !== null || clock.pending) return null;
  // What is missing at this place has its own line, with what to do next.
  if (proof.step !== null || refusalOf(clock, proof) !== null) return null;
  return (
    <WriteFeedback
      state={clock.state}
      saved={null}
      onRetry={() => void proof.retry()}
    />
  );
}

type OpenDay = NonNullable<LiveToday["openDay"]>;

/** A day without a clock-out: which, since when, and the way to put it right. */
function OpenDayLine({
  day,
  timezone,
  centred,
}: {
  readonly day: OpenDay;
  readonly timezone: string;
  readonly centred: boolean;
}) {
  const t = useTranslations("Hr.today");
  const locale = useLocale();
  const words = useDayWords(timezone);
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm leading-6",
        centred && "justify-center",
      )}
      data-testid="hr-open-day"
    >
      <span className="flex min-w-0 items-center gap-2">
        <TriangleAlert
          aria-hidden="true"
          className="size-[18px] shrink-0 text-warning"
        />
        {t("openDay", {
          date: shortDate(day.businessDate, locale, { weekday: true }),
          time: day.clockInAt === undefined ? "" : words.time(day.clockInAt),
        })}
      </span>
      {day.pendingCorrection ? (
        <span className="text-muted">{t("openDayPending")}</span>
      ) : (
        <TextLink
          href={fixHref(day.businessDate)}
          data-testid="hr-open-day-correct"
        >
          {t("requestCorrection")}
          <ArrowRight aria-hidden="true" className="size-4" />
        </TextLink>
      )}
    </div>
  );
}

/** What the person has to know or put right about the clock. */
function Remarks({
  today,
  centred,
}: {
  readonly today: LiveToday;
  readonly centred: boolean;
}) {
  const t = useTranslations("Hr.today");
  const days = [
    ...(runsFromBefore(today)
      ? [
          {
            businessDate: today.businessDate,
            clockInAt: today.clockInAt!,
            pendingCorrection: today.corrections.some(
              ({ businessDate, status }) =>
                businessDate === today.businessDate && status === "PENDING",
            ),
          },
        ]
      : []),
    ...(today.openDay === undefined ? [] : [today.openDay]),
  ];
  const hint = today.onLeave
    ? t("onLeaveHint")
    : days.length === 0 &&
        today.state === "NONWORKING" &&
        today.clockInAt === undefined
      ? t("nonworkingHint")
      : null;
  return (
    <>
      {hint === null ? null : (
        <p
          className={cn(
            "text-sm leading-6 text-muted",
            centred && "text-center",
          )}
        >
          {hint}
        </p>
      )}
      {days.map((day) => (
        <OpenDayLine
          key={day.businessDate}
          day={day}
          timezone={today.timezone}
          centred={centred}
        />
      ))}
    </>
  );
}
