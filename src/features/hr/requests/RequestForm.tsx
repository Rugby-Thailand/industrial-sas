"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Textarea } from "@/components/ui/textarea";
import { useHrQuery } from "@/hooks/useHrQuery";
import { useKeptResult } from "@/hooks/useKeptResult";
import { useQuery } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import type { RefValue } from "@/lib/convex/clientRef";
import { cn } from "@/lib/utils";

import { minutesAsked } from "../../../../convex/model/hr/requestRules";
import { addDays } from "../format";
import { AttachButton, FileList, UnsentFiles } from "../parts/Files";
import { useUploads } from "../parts/useUploads";
import { sentOf, type Route, type Sent } from "./Approvers";
import { DayStrip, lacksTime, STRIP_DAYS, stripStart } from "./DayStrip";
import {
  carried,
  hasWork,
  isMoney,
  takesRange,
  type Draft,
  type FormKind,
  type OwnDay,
  type TimeKind,
} from "./draft";
import {
  FixFields,
  HolidayFields,
  KeptHours,
  OvertimeFields,
  PlaceFields,
  ShiftFields,
  SwapFields,
} from "./fields";
import { fixOf } from "./fix";
import { KindPicker } from "./KindPicker";
import { LeaveFields, type SelfLeave } from "./LeaveFields";
import { FIELD_LINE, type MyRequest } from "./look";
import {
  detailsOf,
  firstDayOf,
  leavePayload,
  missingOf,
  SHORT_REASON,
} from "./payload";
import { QuickReasons } from "./QuickReasons";
import { SendPart } from "./SendPart";
import { useAllowance } from "./useAllowance";
import { useSend } from "./useSend";
import { useBrokenRule, useRefusalWords } from "./useRules";
import { useSettled } from "./useSettled";

export type Settings = RefValue<typeof hrRefs.requestSettings>;

/** The answer of a query, and why there is none. */
type Outcome<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false }
  | undefined;
function read<Value extends { readonly ok: boolean }>(outcome: Outcome<Value>) {
  type Good = Extract<Value, { readonly ok: true }>;
  const value = outcome?.ok ? outcome.value : undefined;
  return {
    value: value?.ok ? (value as Good) : undefined,
    refusal:
      outcome === undefined || value?.ok
        ? undefined
        : value !== undefined && "code" in value
          ? String(value.code)
          : "UNKNOWN",
  };
}

/**
 * One form for everything somebody asks for: what, which days, only what that
 * kind needs, and who will decide. What was typed stays when the kind changes.
 */
export function RequestForm({
  kinds,
  kind,
  initial,
  typed,
  settings,
  leave,
  returned,
  onKind,
  onSent,
}: {
  readonly kinds: readonly FormKind[];
  readonly kind: TimeKind;
  readonly initial: Draft;
  /** Already filled in before another kind was looked at. */
  readonly typed?: Draft | undefined;
  readonly settings: Settings;
  readonly leave: SelfLeave;
  /** A request that was sent back, to correct and send again. */
  readonly returned?: MyRequest | undefined;
  readonly onKind: (kind: FormKind, draft: Draft) => void;
  readonly onSent: (sent: Sent, reason: string) => void;
}) {
  const t = useTranslations("Hr.requestForm");
  const { today } = leave;
  const [draft, setDraft] = useState(typed ?? initial);
  const [baseline] = useState(initial);
  const [opened] = useState(() => Date.now());
  const past = kind === "TIME_FIX";
  const base = past ? addDays(today, 1 - STRIP_DAYS) : today;
  const [shown, setShown] = useState({
    past,
    start: draft.from === "" ? base : stripStart(base, draft.from),
  });
  const start = shown.past === past ? shown.start : base;

  const window = read(
    useHrQuery(hrRefs.ownDays, {
      from: start,
      to: addDays(start, STRIP_DAYS - 1),
    }),
  );
  const kept = useKeptResult(window.value, leave.employeeId, start).data;
  const days = new Map((kept?.items ?? []).map((day) => [day.date, day]));
  const suggested =
    draft.from !== ""
      ? null
      : kind === "OVERTIME"
        ? today
        : past
          ? ([...days.values()]
              .filter((day) => lacksTime(day, today, opened))
              .at(-1)?.date ?? null)
          : null;
  const current: Draft =
    suggested === null ? draft : { ...draft, from: suggested, to: suggested };
  // A chosen day stays known while the strip shows other weeks.
  const outside =
    current.from !== "" &&
    (current.from < start || current.from > addDays(start, STRIP_DAYS - 1));
  const alone = read(
    useHrQuery(
      hrRefs.ownDays,
      outside ? { from: current.from, to: current.from } : "skip",
    ),
  );
  const day: OwnDay | undefined = outside
    ? alone.value?.items[0]
    : days.get(current.from);
  const timezone = kept?.timezone ?? "Asia/Bangkok";
  const noFix =
    day === undefined || !past
      ? null
      : day.kind === "NONE"
        ? "HR_OUTSIDE_EMPLOYMENT"
        : "noFix" in day
          ? day.noFix
          : null;
  const fix =
    past && day !== undefined && noFix === null
      ? fixOf(current, day, timezone)
      : null;
  const details = detailsOf(kind, current, day);

  const countArgs = {
    ...leavePayload(current, true),
    ...(returned?.source === "LEAVE"
      ? { leaveRequestId: returned.id, expectedVersion: returned.version }
      : {}),
  };
  const countKey = JSON.stringify(countArgs);
  const settledCount = useSettled(countArgs, countKey);
  const counts = kind === "LEAVE" && current.from !== "";
  const counted = read(
    useQuery(
      hrRefs.previewLeave,
      counts && settledCount.from !== "" ? settledCount : "skip",
    ),
  );
  const countLive =
    counts && JSON.stringify(settledCount) === countKey
      ? counted.value
      : undefined;
  const count = useKeptResult(
    countLive,
    counts && counted.refusal === undefined ? current.leaveType : null,
    countKey,
  );

  const noYear = counts && counted.refusal === "OPENING_BALANCE_REQUIRED";
  const allowance = useAllowance(
    leave,
    kind === "LEAVE",
    noYear ? settledCount.from : null,
  );

  const otArgs = {
    date: current.from,
    intervals: details?.kind === "OVERTIME" ? details.intervals : ([] as const),
    ...(returned?.source === "REQUEST"
      ? { currentRequestId: returned.id }
      : {}),
  };
  const otKey = JSON.stringify(otArgs);
  const settledOt = useSettled(otArgs, otKey);
  const overtime = read(
    useHrQuery(
      hrRefs.checkOvertime,
      details?.kind === "OVERTIME" && settledOt.intervals.length > 0
        ? settledOt
        : "skip",
    ),
  );
  const week = useKeptResult(
    overtime.value,
    overtime.refusal === undefined ? "week" : null,
    otKey,
  );
  const swap = read(
    useHrQuery(
      hrRefs.swapChoices,
      kind === "SHIFT_SWAP" && current.from !== ""
        ? { date: current.from }
        : "skip",
    ),
  );
  const shifts = read(
    useQuery(
      hrRefs.shiftChoices,
      kind === "SHIFT_CHANGE"
        ? { date: current.from === "" ? today : current.from }
        : "skip",
    ),
  );
  const holidays = read(
    useHrQuery(hrRefs.holidayChoices, kind === "HOLIDAY_CHANGE" ? {} : "skip"),
  );
  const colleague = swap.value?.people.find(
    (person) => person.id === current.colleague,
  );
  const decided = read(useQuery(hrRefs.requestRoute, { kind }));
  const route: Route | undefined =
    decided.value === undefined
      ? undefined
      : kind === "SHIFT_SWAP"
        ? [
            {
              label: "COLLEAGUE",
              hr: false,
              names: [colleague?.name ?? t("colleague")],
              more: 0,
            },
            ...decided.value.steps,
          ]
        : decided.value.steps;

  const setting = settings.find(
    ({ key }) =>
      key === (kind === "LEAVE" ? `LEAVE:${current.leaveType}` : kind),
  );
  const rule = useBrokenRule({
    kind: kind === "LEAVE" || past ? null : kind,
    setting,
    date: current.from === "" ? "" : firstDayOf(kind, current),
    minutes: details === null ? undefined : minutesAsked(details),
    returned,
  });
  const refusalWords = useRefusalWords(setting);
  const refusal =
    noFix ??
    (kind === "LEAVE" && counts
      ? // The form is still getting that leave year ready, or says it could not.
        noYear && allowance.kind !== "REFUSED"
        ? undefined
        : counted.refusal
      : kind === "OVERTIME"
        ? overtime.refusal
        : kind === "SHIFT_SWAP"
          ? (swap.refusal ?? swap.value?.reason ?? undefined)
          : kind === "SHIFT_CHANGE"
            ? shifts.refusal
            : kind === "HOLIDAY_CHANGE"
              ? holidays.refusal
              : undefined) ??
    rule ??
    window.refusal;
  const missing = missingOf(
    kind,
    // Somebody listed for another day is not a choice for this one.
    { ...current, colleague: colleague === undefined ? "" : current.colleague },
    {
      day,
      fixReady: fix?.ready === true,
      fixTooLong: fix?.tooLong === true,
      leaveDays: count.data?.days ?? 0,
      reasonRequired: setting?.reasonRequired !== false,
      fileRequired: setting?.attachmentRequired === true,
    },
  );
  // A date the leave cannot be counted without comes before the refusal.
  const first = missing === "birthDate" || missing === "days" ? missing : null;
  const hint =
    first !== null
      ? t(`need.${first}`)
      : kind === "LEAVE" && allowance.kind === "REFUSED"
        ? t(`allowance.${allowance.who}`)
        : refusal !== undefined && refusal !== null
          ? refusalWords(refusal)
          : missing === null
            ? null
            : t(`need.${missing}`);
  const checked =
    kind === "LEAVE"
      ? countLive !== undefined
      : kind === "OVERTIME"
        ? overtime.value !== undefined && JSON.stringify(settledOt) === otKey
        : true;

  const sending = useSend({
    kind,
    employeeId: leave.employeeId,
    draft: current,
    fix,
    details,
    leaveDays: count.data ?? null,
    returned,
  });
  const { write } = sending;
  const uploads = useUploads();
  const locked = write.locked || sending.pending;
  const guard = useNavigationDraft({
    dirty:
      !write.locked &&
      (returned === undefined
        ? hasWork({
            ...draft,
            // The reason of the last time fix is put in, not typed.
            reason: draft.reason === baseline.reason ? "" : draft.reason,
          })
        : JSON.stringify(draft) !== JSON.stringify(baseline)),
    pending: sending.pending || uploads.busy,
    discard: () => setDraft(baseline),
  });
  const change = (patch: Partial<Draft>) => {
    setDraft((now) => ({ ...now, ...patch }));
    sending.clear();
  };
  const done = (answer: unknown) =>
    guard.settle(() => onSent(sentOf(answer, route), draft.reason));
  const submit = async () => {
    if (hint !== null || !checked || locked || !uploads.settled) return;
    const answer = await sending.send();
    if (answer !== null) done(answer);
  };
  // A file added for another kind goes along, so it is shown here too.
  const showFiles = !past && draft.files.length > 0;
  const canAttach =
    kind === "LEAVE" ||
    kind === "OFFSITE" ||
    (!past && setting?.attachmentRequired === true);

  return (
    <form
      className="max-w-3xl space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {returned === undefined ? (
        <KindPicker
          kinds={kinds}
          value={kind}
          disabled={locked || !uploads.settled}
          onChange={(next) => {
            sending.clear();
            if (isMoney(next)) return onKind(next, draft);
            const moved = carried(current, kind, next);
            setDraft(moved);
            onKind(next, moved);
          }}
        />
      ) : null}
      <DayStrip
        start={start}
        days={days}
        today={today}
        now={opened}
        from={current.from}
        to={current.to}
        range={takesRange(kind)}
        past={past}
        disabled={locked || (past && returned !== undefined)}
        onStart={(next) => setShown({ past, start: next })}
        onChange={(chosen) =>
          change({
            ...chosen,
            // Times belong to the day they were typed for.
            ...(past ? { timeIn: null, timeOut: null } : {}),
          })
        }
      />
      {kind === "LEAVE" ? (
        <LeaveFields
          leave={leave}
          draft={current}
          count={counts ? count.data : undefined}
          stale={count.stale}
          allowance={allowance}
          disabled={locked}
          onChange={change}
        />
      ) : kind === "TIME_FIX" ? (
        fix === null ? null : (
          <FixFields fix={fix} disabled={locked} onChange={change} />
        )
      ) : kind === "OVERTIME" ? (
        <OvertimeFields
          draft={current}
          day={day}
          check={week.data}
          disabled={locked}
          onChange={change}
        />
      ) : kind === "OFFSITE" ? (
        <PlaceFields draft={current} disabled={locked} onChange={change} />
      ) : kind === "SHIFT_SWAP" ? (
        swap.value === undefined ? null : (
          <SwapFields
            choices={swap.value}
            draft={current}
            disabled={locked}
            onChange={change}
          />
        )
      ) : kind === "SHIFT_CHANGE" ? (
        shifts.value === undefined ? null : (
          <ShiftFields
            choices={shifts.value}
            draft={current}
            disabled={locked}
            onChange={change}
          />
        )
      ) : holidays.value === undefined ? null : (
        <HolidayFields
          choices={holidays.value}
          draft={current}
          disabled={locked}
          onChange={change}
        />
      )}
      <KeptHours
        overtime={kind === "OVERTIME"}
        draft={current}
        disabled={locked}
        onChange={change}
      />
      <div className="space-y-1">
        {past ? (
          <QuickReasons
            value={draft.reason}
            disabled={locked}
            onChange={(reason) => change({ reason })}
          />
        ) : null}
        <div className="flex items-end gap-1">
          <Textarea
            aria-label={t("reason")}
            placeholder={
              kind === "LEAVE" || past
                ? t("reasonAtLeast", { count: SHORT_REASON })
                : setting?.reasonRequired === false
                  ? t("reasonOptional")
                  : t("reason")
            }
            value={draft.reason}
            rows={1}
            maxLength={1000}
            disabled={locked}
            className={cn(FIELD_LINE, "min-w-0 flex-1 resize-none leading-6")}
            onChange={(event) => change({ reason: event.target.value })}
          />
          {canAttach ? (
            <AttachButton
              disabled={locked}
              onFiles={(files) =>
                uploads.add(files, {
                  held: draft.files.length,
                  onUploaded: (sent) =>
                    setDraft((now) => ({
                      ...now,
                      files: [...now.files, ...sent],
                    })),
                })
              }
            />
          ) : null}
        </div>
        {canAttach || showFiles ? (
          <FileList
            files={draft.files}
            disabled={locked}
            onChange={(files) => change({ files })}
          />
        ) : null}
        <UnsentFiles uploads={uploads} />
      </div>
      <SendPart
        sending={sending}
        hint={hint}
        refused={refusal != null && first === null}
        ready={checked && uploads.settled}
        route={route}
        again={returned !== undefined}
        onSent={done}
      />
    </form>
  );
}
