"use client";

import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  Clock,
  House,
  LogIn,
  LogOut,
  MapPin,
  Minus,
  PartyPopper,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, type ComponentProps } from "react";

import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/SelectControl";
import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";
import { cn } from "@/lib/utils";

import { TimeAxis, TimeBar } from "../parts/TimeBar";
import { axisOf } from "../parts/dayLine";
import { shortDate } from "../parts/shortDate";
import { hoursText } from "../shifts/dates";
import { ShiftIcon } from "../shifts/ShiftIcon";
import { overtimeOf, partOfDay, type Draft, type OwnDay } from "./draft";
import { fixText, type Fix } from "./fix";
import { FIELD_LINE } from "./look";
import { Words } from "./Words";

interface FieldProps {
  readonly draft: Draft;
  readonly disabled: boolean;
  readonly onChange: (patch: Partial<Draft>) => void;
}
type Answer<Ref> = Extract<Ref, { readonly ok: true }>;
export type SwapChoices = Answer<RefValue<typeof hrRefs.swapChoices>>;
export type ShiftChoices = Answer<RefValue<typeof hrRefs.shiftChoices>>;
export type HolidayChoices = Answer<RefValue<typeof hrRefs.holidayChoices>>;
export type OvertimeCheck = Answer<RefValue<typeof hrRefs.checkOvertime>>;

function TimeField({
  icon: Icon,
  label,
  ...props
}: ComponentProps<"input"> & {
  readonly icon: typeof LogIn;
  readonly label: string;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className="flex min-h-touch items-center gap-2 text-sm leading-6 text-muted dense:min-h-control"
    >
      <Icon aria-hidden="true" className="size-[18px] shrink-0" />
      {label}
      <Input
        {...props}
        id={id}
        type="time"
        className={cn(FIELD_LINE, "w-auto font-semibold tabular-nums")}
      />
    </label>
  );
}

/** What counts now, what is added, and the two times. */
export function FixFields({
  fix,
  disabled,
  onChange,
}: Omit<FieldProps, "draft"> & { readonly fix: Fix }) {
  const t = useTranslations("Hr.requestForm");
  const axis = axisOf(fix.marks);
  return (
    <div className="space-y-2">
      <div>
        <TimeBar
          marks={fix.marks}
          axis={axis}
          label={t("fixBar", { time: fixText(fix) })}
        />
        <TimeAxis axis={axis} />
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <TimeField
          icon={LogIn}
          label={t("timeIn")}
          value={fix.timeIn}
          disabled={disabled}
          onChange={(event) => onChange({ timeIn: event.target.value })}
        />
        <TimeField
          icon={LogOut}
          label={t("timeOut")}
          value={fix.timeOut}
          disabled={disabled}
          onChange={(event) => onChange({ timeOut: event.target.value })}
        />
        <p className="text-xs leading-5 text-muted">
          {fix.outNextDay ? (
            <b className="font-semibold text-warning">
              {t("outNextDay")}
              {fix.inDayBefore || fix.fromShift ? " · " : null}
            </b>
          ) : null}
          {[
            fix.fromShift ? t("fromShift") : null,
            fix.marks.some((mark) => mark.kind === "ADDED")
              ? t("striped")
              : null,
            fix.inDayBefore ? t("inDayBefore") : null,
          ]
            .filter((word) => word !== null)
            .join(" · ")}
        </p>
      </div>
    </div>
  );
}

/** The longest the slider goes; a day off can be a whole day of work. */
const mostOvertime = (day: OwnDay | undefined) =>
  day?.kind === "WORK" ? 6 * 60 : 12 * 60;

/** When it starts, how long, and what the week comes to. */
export function OvertimeFields({
  draft,
  day,
  check,
  disabled,
  onChange,
}: FieldProps & {
  readonly day: OwnDay | undefined;
  readonly check: OvertimeCheck | undefined;
}) {
  const t = useTranslations("Hr.requestForm");
  const time = overtimeOf(draft, day);
  const hours = draft.otMinutes / 60;
  const limit = check?.weeklyLimitMinutes ?? 0;
  const part = (minutes: number) =>
    `${Math.min(100, (minutes / Math.max(limit, 1)) * 100)}%`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="flex min-h-touch items-center gap-2 text-sm leading-6 text-text tabular-nums dense:min-h-control">
          <Input
            type="time"
            aria-label={t("otStart")}
            value={time.start}
            disabled={disabled}
            className={cn(FIELD_LINE, "w-auto font-semibold tabular-nums")}
            onChange={(event) => onChange({ otStart: event.target.value })}
          />
          –<b className="text-[0.9375rem] font-semibold">{time.end}</b>
          {time.endsNextDay ? (
            <span className="text-xs leading-5 text-muted">{t("nextDay")}</span>
          ) : null}
        </span>
        <span className="flex min-w-48 flex-1 items-center gap-3">
          <input
            type="range"
            min={30}
            max={Math.max(mostOvertime(day), draft.otMinutes)}
            step={30}
            value={draft.otMinutes}
            disabled={disabled}
            aria-label={t("otHours")}
            aria-valuetext={t("hours", { hours })}
            className="h-9 min-w-0 flex-1 cursor-pointer accent-link focus-ring disabled:cursor-not-allowed"
            onChange={(event) =>
              onChange({ otMinutes: Number(event.target.value) })
            }
          />
          <b className="w-16 shrink-0 text-right text-[0.9375rem] leading-6 font-semibold text-text tabular-nums">
            {t("hours", { hours })}
          </b>
        </span>
      </div>
      {check === undefined ? null : (
        <div className="space-y-1.5">
          <span
            aria-hidden="true"
            className="flex h-2 overflow-hidden rounded-full bg-data-track forced-colors:border forced-colors:border-[CanvasText]"
          >
            <span
              className="bg-data-1 forced-colors:bg-[CanvasText]"
              style={{
                width: part(check.weeklyMinutes - check.requestedMinutes),
              }}
            />
            <span
              className={
                check.exceedsWeeklyLimit
                  ? "bg-warning"
                  : "bg-[repeating-linear-gradient(135deg,var(--token-data-1)_0_3px,transparent_3px_6px)]"
              }
              style={{ width: part(check.requestedMinutes) }}
            />
          </span>
          <p
            role="status"
            className={cn(
              "text-sm leading-6 text-muted",
              check.exceedsWeeklyLimit && "text-warning",
            )}
          >
            {t(check.exceedsWeeklyLimit ? "weekOver" : "week", {
              hours: Math.round(check.weeklyMinutes / 6) / 10,
              limit: limit / 60,
            })}
          </p>
        </div>
      )}
    </div>
  );
}

/** Hours of a request that was sent back, which this form does not ask for. */
export function KeptHours({
  overtime,
  draft,
  disabled,
  onChange,
}: FieldProps & { readonly overtime: boolean }) {
  const t = useTranslations("Hr.requestForm");
  const part = partOfDay(draft);
  const shown = overtime ? draft.kept : part === undefined ? [] : [part];
  return shown.length === 0 ? null : (
    <ul className="flex flex-wrap gap-x-4">
      {shown.map((range) => {
        const time = `${range.startTime}–${range.endTime}`;
        return (
          <li
            key={time}
            className="flex items-center gap-1.5 text-sm leading-6 text-text tabular-nums"
          >
            <Clock aria-hidden="true" className="size-4 shrink-0 text-muted" />
            {t(overtime ? "alsoTime" : "onlyTime", { time })}
            <IconButton
              label={t("removeTime", { name: time })}
              disabled={disabled}
              onClick={() =>
                onChange({ kept: draft.kept.filter((one) => one !== range) })
              }
            >
              <X aria-hidden="true" />
            </IconButton>
          </li>
        );
      })}
    </ul>
  );
}

/** Off site, with the place, or from home. */
export function PlaceFields({ draft, disabled, onChange }: FieldProps) {
  const t = useTranslations("Hr.requestForm");
  return (
    <div className="space-y-2">
      <Words
        label={t("where")}
        value={draft.place}
        disabled={disabled}
        options={[
          {
            value: "OFFSITE",
            label: (
              <>
                <MapPin aria-hidden="true" className="size-4" />
                {t("offsite")}
              </>
            ),
          },
          {
            value: "HOME",
            label: (
              <>
                <House aria-hidden="true" className="size-4" />
                {t("home")}
              </>
            ),
          },
        ]}
        onChange={(place) => onChange({ place: place as Draft["place"] })}
      />
      {draft.place === "HOME" ? null : (
        <Input
          aria-label={t("location")}
          placeholder={t("location")}
          value={draft.location}
          maxLength={300}
          disabled={disabled}
          className={FIELD_LINE}
          onChange={(event) => onChange({ location: event.target.value })}
        />
      )}
    </div>
  );
}

type Shift = NonNullable<SwapChoices["people"][number]["shift"]>;
function ShiftWord({ shift }: { readonly shift: Shift | null | undefined }) {
  const t = useTranslations("Hr.requestForm");
  return (
    <span className="inline-flex items-center gap-1.5 text-sm leading-6 text-muted">
      {shift == null ? (
        <>
          <Minus aria-hidden="true" className="size-4 shrink-0" />
          {t("off")}
        </>
      ) : (
        <>
          <ShiftIcon startTime={shift.startTime} color={shift.color} />
          {shift.name}
        </>
      )}
    </span>
  );
}

/** Who to swap with: a name, a picture of the shift, one tap. */
export function SwapFields({
  choices,
  draft,
  disabled,
  onChange,
}: FieldProps & { readonly choices: SwapChoices }) {
  const t = useTranslations("Hr.requestForm");
  const name = useId();
  if (choices.reason !== null) return null;
  return (
    <div className="space-y-1">
      <p className="flex flex-wrap items-center gap-x-2 text-sm leading-6 text-muted">
        {t("yours")}
        <ShiftWord shift={choices.own?.shift} />
        <ArrowLeftRight aria-hidden="true" className="size-4 shrink-0" />
        <span className="text-xs leading-5">{t("theyAgree")}</span>
      </p>
      {choices.people.length === 0 ? (
        <p role="status" className="py-2 text-sm leading-6 text-text">
          {t("nobodyToSwap")}
        </p>
      ) : (
        <div
          role="radiogroup"
          aria-label={t("swapWith")}
          className="grid max-h-64 overflow-y-auto sm:grid-cols-2 sm:gap-x-6"
        >
          {choices.people.map((person) => (
            <label
              key={person.id}
              className="flex min-h-touch cursor-pointer items-center gap-3 border-b border-border py-1 text-sm leading-6 text-text has-checked:font-semibold has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring"
            >
              <input
                type="radio"
                className="peer sr-only"
                name={name}
                value={person.id}
                checked={person.id === draft.colleague}
                disabled={disabled}
                onChange={() => onChange({ colleague: person.id })}
              />
              <EntityAvatar name={person.name} seed={person.id} size="sm" />
              <span className="min-w-0 flex-1 wrap-anywhere">
                {person.name}
              </span>
              <ShiftWord shift={person.shift} />
              <Check
                aria-hidden="true"
                className="invisible size-4 shrink-0 text-link peer-checked:visible"
              />
            </label>
          ))}
        </div>
      )}
      {choices.more ? (
        <p className="text-xs leading-5 text-muted">{t("moreColleagues")}</p>
      ) : null}
    </div>
  );
}

/** The new shift, by name and hours. */
export function ShiftFields({
  choices,
  draft,
  disabled,
  onChange,
}: FieldProps & { readonly choices: ShiftChoices }) {
  const t = useTranslations("Hr.requestForm");
  if (choices.items.length === 0)
    return (
      <p role="status" className="text-sm leading-6 text-text">
        {t("noShifts")}
      </p>
    );
  return (
    <Words
      label={t("newShift")}
      value={draft.shift}
      disabled={disabled}
      options={choices.items.map((shift) => ({
        value: shift.id,
        label: (
          <>
            <ShiftIcon startTime={shift.startTime} color={shift.color} />
            {shift.name}
            <span className="font-normal tabular-nums">{hoursText(shift)}</span>
          </>
        ),
      }))}
      onChange={(shift) => onChange({ shift })}
    />
  );
}

/** Which holiday moves, and to which day. */
export function HolidayFields({
  choices,
  draft,
  disabled,
  onChange,
}: FieldProps & { readonly choices: HolidayChoices }) {
  const t = useTranslations("Hr.requestForm");
  const locale = useLocale();
  if (choices.items.length === 0)
    return (
      <p role="status" className="text-sm leading-6 text-text">
        {t("noHolidays")}
      </p>
    );
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <PartyPopper
        aria-hidden="true"
        className="size-5 shrink-0 text-muted max-sm:hidden"
      />
      <SelectControl
        label={t("holidayToMove")}
        placeholder={t("holidayToMove")}
        emptyLabel={t("holidayToMove")}
        value={draft.holiday}
        disabled={disabled}
        options={choices.items.map(({ date, name }) => ({
          value: date,
          label: `${shortDate(date, locale, { weekday: true })} · ${name}`,
        }))}
        onValueChange={(holiday) => onChange({ holiday })}
        className={cn(FIELD_LINE, "w-full sm:w-80")}
      />
      <span className="flex min-h-9 items-center gap-2 text-sm leading-6">
        <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
        {draft.from === "" ? (
          <span className="text-muted">{t("pickNewDay")}</span>
        ) : (
          <b className="font-semibold text-text">
            {shortDate(draft.from, locale, { weekday: true })}
          </b>
        )}
      </span>
    </div>
  );
}
