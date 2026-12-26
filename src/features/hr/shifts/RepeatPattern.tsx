"use client";

import { Check, Minus, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/PageHeader";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { TextLink } from "@/components/ui/TextLink";
import { useMutation, useQuery } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import { cn } from "@/lib/utils";

import { inclusiveDayCount } from "../../../../convex/model/hr/calendar";
import { addDays } from "../format";
import { HrInlineError, HrQueryState, WriteFeedback } from "../HrShared";
import { useHrWrite, type HrWriteState } from "../useHrWrite";
import { dayText } from "./dates";
import {
  crewLetter,
  cycleName,
  daysAllowed,
  dealt,
  freeName,
  MAX_CREWS,
  MAX_ROUND,
  nextCrew,
  nextSlot,
  OUT,
  sameSlots,
  shiftByOf,
  slotOn,
  slotsOf,
  startingPoints,
  usualCrews,
  type SavedPattern,
  type Slot,
} from "./patternModel";
import { SHIFT_LIST_ROUTE } from "./routes";
import { MarkIcon } from "./ShiftIcon";
import type { RosterPerson, ShiftRow } from "./types";
import {
  letteringOf,
  letterOf,
  rowNames,
  shortName,
  type Mark,
} from "./weekModel";

/** What a repeat came to, for the week it returns to. */
export interface Repeated {
  readonly from: string;
  readonly people: number;
  readonly skipped: number;
  readonly details: readonly string[];
}

type Patterns =
  | undefined
  | { readonly ok: false; readonly requestId: string }
  | {
      readonly ok: true;
      readonly value:
        | { readonly ok: false; readonly code: string }
        | { readonly ok: true; readonly items: readonly SavedPattern[] };
    };
type Applied = {
  readonly skipped?: number;
  readonly skippedCells?: readonly {
    readonly employeeId: string;
    readonly date: string;
    readonly code: string;
  }[];
};

const OWN = "own";
const FORTNIGHT = 14;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Repeat a cycle for the team on screen, in crews that relieve each other. */
export function RepeatPattern(props: {
  readonly siteId: string;
  /** The Monday the plan starts on unless another day is chosen. */
  readonly start: string;
  /** Everybody who can be planned, at most 50; undefined while it loads. */
  readonly people: readonly RosterPerson[] | undefined;
  readonly team: string;
  /** Shifts that can be rostered. */
  readonly shifts: readonly ShiftRow[];
  readonly onBack: () => void;
  readonly onApplied: (result: Repeated) => void;
}) {
  const t = useTranslations("Hr.shifts.repeat");
  const w = useTranslations("Hr.shifts.week");
  const { people } = props;
  const outcome = useQuery(hrRefs.shiftPatterns, {
    warehouseId: props.siteId,
  } as never) as Patterns;
  return (
    <>
      <PageHeader
        title={w("repeat")}
        meta={
          <span>
            {props.team}
            {people === undefined
              ? null
              : ` · ${w("people", { count: people.length })}`}
          </span>
        }
        backFallbackHref={null}
      />
      {props.shifts.length === 0 ? (
        <EmptyState
          title={t("empty")}
          action={<TextLink href={SHIFT_LIST_ROUTE}>{w("addShift")}</TextLink>}
        />
      ) : (
        <HrQueryState outcome={people === undefined ? undefined : outcome}>
          {() =>
            outcome?.ok !== true || people === undefined ? null : !outcome.value
                .ok ? (
              <HrInlineError code={outcome.value.code} />
            ) : (
              <RepeatForm
                {...props}
                people={people}
                patterns={outcome.value.items}
              />
            )
          }
        </HrQueryState>
      )}
    </>
  );
}

function RepeatForm({
  siteId,
  start,
  people,
  shifts,
  patterns,
  onBack,
  onApplied,
}: Omit<Parameters<typeof RepeatPattern>[0], "people"> & {
  readonly people: readonly RosterPerson[];
  readonly patterns: readonly SavedPattern[];
}) {
  const t = useTranslations("Hr.shifts.repeat");
  const w = useTranslations("Hr.shifts.week");
  const form = useTranslations("Hr.form");
  const locale = useLocale();
  const id = useId();
  const shiftOf = new Map(shifts.map((shift) => [shift.id, shift]));
  const nameOf = (slot: Slot) =>
    slot === null ? w("off") : (shiftOf.get(slot)?.name ?? "");
  const nameFor = (slots: readonly Slot[]) => cycleName(slots, nameOf);

  // Saved cycles whose shifts can all still be rostered, then the starting
  // points nobody has saved yet.
  const saved = patterns.filter(
    (pattern) =>
      pattern.status === "ACTIVE" &&
      slotsOf(pattern).every((slot) => slot === null || shiftOf.has(slot)),
  );
  const cycles = [
    ...saved.map((pattern) => ({
      key: pattern.id,
      name: pattern.name,
      slots: slotsOf(pattern),
    })),
    ...startingPoints(shifts)
      .filter((slots) => !saved.some((p) => sameSlots(slotsOf(p), slots)))
      .map((slots) => ({
        key: `start ${slots.join(",")}`,
        name: nameFor(slots),
        slots,
      })),
  ];
  const [chosen, setChosen] = useState<string | null>(null);
  const [own, setOwn] = useState<readonly Slot[]>([]);
  const isOwn = chosen === OWN;
  const cycle = cycles.find((item) => item.key === chosen) ?? cycles[0];
  const slots = isOwn ? own : (cycle?.slots ?? []);
  const key = isOwn ? OWN : (cycle?.key ?? "");

  const [from, setFrom] = useState(start);
  const [to, setTo] = useState(() =>
    addDays(start, Math.min(28, daysAllowed(people.length)) - 1),
  );
  const [crewCount, setCrewCount] = useState<number | null>(null);
  const crews = Math.max(
    1,
    Math.min(crewCount ?? usualCrews(slots), slots.length, MAX_CREWS),
  );
  // Which crew somebody is in lives on this screen only.
  const [moved, setMoved] = useState<ReadonlyMap<string, number>>(new Map());
  const even = dealt(people, crews);
  const crewOf = (personId: string) => {
    const crew = moved.get(personId) ?? even.get(personId)!;
    return crew < crews ? crew : even.get(personId)!;
  };
  const included = people.filter((person) => crewOf(person.id) !== OUT);

  const save = useMutation(hrRefs.saveShiftPattern);
  const apply = useMutation(hrRefs.applyShiftPattern);
  const saving = useHrWrite<{ readonly documentId?: string }>(
    `shift-pattern-save:${siteId}`,
  );
  const applying = useHrWrite<Applied>(`shift-pattern-apply:${siteId}`);
  const pending = saving.pending || applying.pending;
  const locked = saving.locked || applying.locked;
  const dirty =
    chosen !== null || crewCount !== null || moved.size > 0 || from !== start;
  const guard = useDraftGuard(
    dirty && applying.state.kind !== "SAVED",
    () => {
      setChosen(null);
      setCrewCount(null);
      setMoved(new Map());
      setFrom(start);
    },
    pending,
  );

  const days =
    DATE.test(from) && DATE.test(to) && to >= from
      ? inclusiveDayCount(from, to)
      : 0;
  const most = daysAllowed(included.length);
  const problem =
    days === 0
      ? t("datesWrong")
      : included.length === 0
        ? t("nobody")
        : days > most
          ? t("tooLong", { people: included.length, days: most })
          : slots.every((slot) => slot === null)
            ? t("onlyOff")
            : null;

  const shortOf = (employeeId: string) =>
    shortName(
      people.find((person) => person.id === employeeId)?.displayName ?? "",
    );
  const applied = (state: HrWriteState<Applied>) => {
    if (state.kind !== "SAVED") return;
    const cells = state.value.skippedCells ?? [];
    const skipped = state.value.skipped ?? 0;
    const result: Repeated = {
      from,
      people: included.length,
      skipped,
      details: [
        ...cells.map((cell) =>
          [
            shortOf(cell.employeeId),
            dayText(cell.date, locale),
            t(`skipWhy.${t.has(`skipWhy.${cell.code}`) ? cell.code : "OTHER"}`),
          ].join(" · "),
        ),
        ...(skipped > cells.length
          ? [t("skippedMore", { count: skipped - cells.length })]
          : []),
      ],
    };
    guard.settle(() => onApplied(result));
  };
  const applyTo = async (pattern: {
    readonly id: string;
    readonly version: number;
  }) => {
    applied(
      await applying.submit((requestId) =>
        apply({
          requestId,
          warehouseId: siteId,
          patternId: pattern.id,
          expectedVersion: pattern.version,
          anchorDate: from,
          from,
          to,
          employees: included.map((person) => ({
            employeeId: person.id,
            shiftBy: shiftByOf(crewOf(person.id), crews, slots.length),
          })),
          locked: "SKIP",
        } as never),
      ),
    );
  };
  // A cycle that was switched off is switched on again, not saved twice.
  const known = patterns.find((pattern) => sameSlots(slotsOf(pattern), slots));
  const afterSave = async (
    state: HrWriteState<{ readonly documentId?: string }>,
  ) => {
    if (state.kind !== "SAVED" || state.value.documentId === undefined) return;
    // The list may already show the saved cycle when a lost answer arrives.
    const listed =
      known?.status === "ACTIVE" && known.id === state.value.documentId;
    await applyTo({
      id: state.value.documentId,
      version: listed ? known.version : (known?.version ?? 0) + 1,
    });
  };
  const run = async () => {
    if (problem !== null || locked) return;
    saving.reset();
    applying.reset();
    if (known?.status === "ACTIVE") {
      await applyTo(known);
      return;
    }
    await afterSave(
      await saving.submit((requestId) =>
        save({
          requestId,
          warehouseId: siteId,
          ...(known === undefined ? {} : { patternId: known.id }),
          expectedVersion: known?.version ?? 0,
          name: known?.name ?? freeName(nameFor(slots), patterns),
          status: "ACTIVE",
          slots: slots.map((slot) => (slot === null ? {} : { shiftId: slot })),
        } as never),
      ),
    );
  };

  const markFor = (slot: Slot): Mark => {
    const shift = slot === null ? undefined : shiftOf.get(slot);
    return shift === undefined ? { kind: "OFF" } : { kind: "SHIFT", shift };
  };
  const lettering = letteringOf([], shifts);
  const codeOf = (slot: Slot) => letterOf(markFor(slot), lettering);
  const names = rowNames(people);

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void run();
      }}
      className="max-w-3xl space-y-6"
    >
      <fieldset disabled={locked} className="min-w-0">
        <legend className="mb-1 text-sm font-semibold text-text">
          {t("pattern")}
        </legend>
        <div className="divide-y divide-border">
          {[
            ...cycles,
            { key: OWN, name: t("own"), slots: isOwn ? own : null },
          ].map((item) => (
            <label
              key={item.key}
              className="relative flex min-h-touch cursor-pointer items-center gap-3 px-1 py-2 hover:bg-raised has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring"
            >
              <input
                type="radio"
                className="sr-only"
                name={`${id}-cycle`}
                checked={key === item.key}
                onChange={() => {
                  setChosen(item.key);
                  // My own cycle starts from the one that was on screen.
                  if (item.key === OWN && own.length === 0)
                    setOwn(
                      slots.length > 0 ? slots : [shifts[0]?.id ?? null, null],
                    );
                }}
              />
              <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <span
                  className={cn(
                    "text-sm leading-6",
                    key === item.key && "font-semibold",
                  )}
                >
                  {item.name}
                </span>
                {item.slots === null ? null : (
                  <span
                    aria-hidden="true"
                    className="flex min-w-0 flex-wrap items-center gap-1"
                  >
                    {item.slots.slice(0, FORTNIGHT).map((slot, index) => (
                      <MarkIcon key={index} mark={markFor(slot)} />
                    ))}
                    {item.slots.length > FORTNIGHT ? "…" : null}
                  </span>
                )}
              </span>
              <Check
                aria-hidden="true"
                className={cn(
                  "size-4 shrink-0 text-link",
                  key !== item.key && "invisible",
                )}
              />
            </label>
          ))}
        </div>
        {isOwn ? (
          <OwnCycle
            slots={own}
            shifts={shifts}
            nameOf={nameOf}
            codeOf={codeOf}
            markFor={markFor}
            disabled={locked}
            onChange={setOwn}
          />
        ) : null}
      </fieldset>

      <fieldset disabled={locked} className="min-w-0">
        <legend className="mb-2 text-sm font-semibold text-text">
          {t("dates")}
        </legend>
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          {(
            [
              ["from", from, setFrom],
              ["to", to, setTo],
            ] as const
          ).map(([field, value, change]) => (
            <FormField key={field} id={`${id}-${field}`} label={t(field)}>
              {(props) => (
                <Input
                  {...props}
                  type="date"
                  value={value}
                  className="px-2"
                  onChange={(event) => change(event.target.value)}
                />
              )}
            </FormField>
          ))}
        </div>
      </fieldset>

      <section aria-label={t("crews")} className="min-w-0 space-y-4">
        <Stepper
          label={t("crews")}
          value={String(crews)}
          less={t("fewer")}
          more={t("extra")}
          canLess={crews > 1 && !locked}
          canMore={crews < Math.min(MAX_CREWS, slots.length) && !locked}
          onStep={(by) => {
            setCrewCount(crews + by);
            setMoved(new Map());
          }}
        />
        {Array.from({ length: crews }, (_, crew) => (
          <Crew key={crew} title={t("crew", { crew: crewLetter(crew) })}>
            <Fortnight
              label={t("fortnight", { crew: crewLetter(crew) })}
              days={
                days === 0
                  ? []
                  : Array.from(
                      { length: Math.min(FORTNIGHT, days) },
                      (_, i) => {
                        const date = addDays(from, i);
                        const slot = slotOn(
                          slots,
                          from,
                          date,
                          shiftByOf(crew, crews, slots.length),
                        );
                        return {
                          date,
                          mark: markFor(slot),
                          code: codeOf(slot),
                          spoken: `${dayText(date, locale)} ${nameOf(slot)}`,
                        };
                      },
                    )
              }
            />
            <Faces>
              {people
                .filter((person) => crewOf(person.id) === crew)
                .map((person) => (
                  <Face
                    key={person.id}
                    person={person}
                    name={names.get(person.id)!.name}
                    code={names.get(person.id)!.code}
                    disabled={locked}
                    label={t(crew + 1 < crews ? "face" : "faceLast", {
                      name: person.displayName,
                      crew: crewLetter(crew),
                    })}
                    onMove={() =>
                      setMoved(
                        new Map(moved).set(person.id, nextCrew(crew, crews)),
                      )
                    }
                  />
                ))}
            </Faces>
          </Crew>
        ))}
        {included.length === people.length ? null : (
          <Crew title={t("out")}>
            <Faces>
              {people
                .filter((person) => crewOf(person.id) === OUT)
                .map((person) => (
                  <Face
                    key={person.id}
                    person={person}
                    name={names.get(person.id)!.name}
                    code={names.get(person.id)!.code}
                    disabled={locked}
                    label={t("faceOut", {
                      name: person.displayName,
                      crew: crewLetter(0),
                    })}
                    onMove={() =>
                      setMoved(
                        new Map(moved).set(person.id, nextCrew(OUT, crews)),
                      )
                    }
                  />
                ))}
            </Faces>
          </Crew>
        )}
        <p className="text-xs leading-5 text-muted">{t("hint")}</p>
      </section>

      <StickyActionBar className="-bottom-3 grid gap-2 sm:-bottom-4 sm:flex sm:flex-wrap sm:items-center [@media(max-height:30rem)]:bottom-0">
        {saving.state.kind === "IDLE" || saving.state.kind === "SAVED" ? (
          <WriteFeedback
            state={applying.state}
            saved={null}
            onRetry={() => void applying.retry().then(applied)}
          />
        ) : (
          <WriteFeedback
            state={saving.state}
            onRetry={() => void saving.retry().then(afterSave)}
          />
        )}
        <p
          id={`${id}-note`}
          {...(problem === null ? {} : { role: "status" })}
          className={cn(
            "min-w-0 flex-1 text-xs leading-5",
            problem === null ? "text-muted" : "font-medium text-text",
          )}
        >
          {problem ?? t("noUndo")}
        </p>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onBack}
          >
            {form("cancel")}
          </Button>
          <Button
            type="submit"
            className="flex-1 sm:flex-none"
            aria-describedby={`${id}-note`}
            disabled={problem !== null || locked}
            pending={pending}
          >
            {t("apply", { count: included.length })}
          </Button>
        </div>
      </StickyActionBar>
    </form>
  );
}

function Stepper({
  label,
  value,
  less,
  more,
  canLess,
  canMore,
  onStep,
}: {
  readonly label: string;
  readonly value: string;
  readonly less: string;
  readonly more: string;
  readonly canLess: boolean;
  readonly canMore: boolean;
  readonly onStep: (by: 1 | -1) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <p className="mr-auto text-sm font-semibold text-text sm:mr-2">{label}</p>
      <IconButton label={less} disabled={!canLess} onClick={() => onStep(-1)}>
        <Minus aria-hidden="true" />
      </IconButton>
      <output className="min-w-8 text-center text-sm font-semibold tabular-nums">
        {value}
      </output>
      <IconButton label={more} disabled={!canMore} onClick={() => onStep(1)}>
        <Plus aria-hidden="true" />
      </IconButton>
    </div>
  );
}

/** One round, drawn as days; a tap on a day goes to its next shift. */
function OwnCycle({
  slots,
  shifts,
  nameOf,
  codeOf,
  markFor,
  disabled,
  onChange,
}: {
  readonly slots: readonly Slot[];
  readonly shifts: readonly ShiftRow[];
  readonly nameOf: (slot: Slot) => string;
  readonly codeOf: (slot: Slot) => string | null;
  readonly markFor: (slot: Slot) => Mark;
  readonly disabled: boolean;
  readonly onChange: (slots: readonly Slot[]) => void;
}) {
  const t = useTranslations("Hr.shifts.repeat");
  return (
    <div className="mt-2 space-y-2 px-1">
      <Stepper
        label={t("oneRound")}
        value={t("days", { count: slots.length })}
        less={t("less")}
        more={t("more")}
        canLess={slots.length > 1 && !disabled}
        canMore={slots.length < MAX_ROUND && !disabled}
        onStep={(by) =>
          onChange(by === 1 ? [...slots, null] : slots.slice(0, -1))
        }
      />
      <div className="grid grid-cols-7 gap-1 sm:max-w-md">
        {slots.map((slot, index) => (
          <button
            key={index}
            type="button"
            disabled={disabled}
            aria-label={t("slot", { day: index + 1, shift: nameOf(slot) })}
            onClick={() =>
              onChange(
                slots.map((item, i) =>
                  i === index ? nextSlot(item, shifts) : item,
                ),
              )
            }
            className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-md bg-raised px-0.5 py-1 focus-ring hover:bg-selected disabled:opacity-60"
          >
            <span className="text-[0.6875rem] leading-none text-muted tabular-nums">
              {index + 1}
            </span>
            <MarkIcon mark={markFor(slot)} className="size-4" />
            {codeOf(slot) === null ? null : (
              <span className="line-clamp-1 max-w-full text-[0.625rem] leading-tight wrap-anywhere text-text">
                {codeOf(slot)}
              </span>
            )}
          </button>
        ))}
      </div>
      <p className="text-xs leading-5 text-muted">{t("tapDay")}</p>
    </div>
  );
}

function Crew({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <div
      role="group"
      aria-labelledby={id}
      className="border-t border-border pt-3"
    >
      <p id={id} className="mb-1.5 text-sm font-semibold text-text">
        {title}
      </p>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

/** A crew's first two weeks: a week per line on a phone, one line beyond. */
function Fortnight({
  label,
  days,
}: {
  readonly label: string;
  readonly days: readonly {
    readonly date: string;
    readonly mark: Mark;
    readonly code: string | null;
    readonly spoken: string;
  }[];
}) {
  return (
    <ol
      aria-label={label}
      className="grid grid-cols-7 gap-y-2 sm:grid-cols-[repeat(14,minmax(0,1fr))]"
    >
      {days.map((day) => (
        <li
          key={day.date}
          title={day.spoken}
          className="relative flex min-w-0 flex-col items-center gap-1"
        >
          <span className="sr-only">{day.spoken}</span>
          <span
            aria-hidden="true"
            className="text-[0.6875rem] leading-none text-muted tabular-nums"
          >
            {Number(day.date.slice(8))}
          </span>
          <span className="flex h-4 items-center">
            <MarkIcon mark={day.mark} />
          </span>
          {day.code === null ? null : (
            <span
              aria-hidden="true"
              className="line-clamp-1 max-w-full text-[0.625rem] leading-tight wrap-anywhere text-text"
            >
              {day.code}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

function Faces({ children }: { readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(4rem,1fr))] gap-x-1 gap-y-2 sm:grid-cols-[repeat(auto-fill,minmax(5rem,1fr))]">
      {children}
    </div>
  );
}

function Face({
  person,
  name,
  code,
  label,
  disabled,
  onMove,
}: {
  readonly person: RosterPerson;
  readonly name: string;
  readonly code: string | undefined;
  readonly label: string;
  readonly disabled: boolean;
  readonly onMove: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onMove}
      className="flex min-w-0 flex-col items-center gap-1 rounded-md py-1 text-center text-xs leading-snug focus-ring hover:bg-raised disabled:opacity-60"
    >
      <EntityAvatar name={person.displayName} seed={person.code} size="sm" />
      <span className="max-w-full wrap-break-word">
        {name}
        {code === undefined ? null : (
          <span className="block text-[0.6875rem] text-muted">{code}</span>
        )}
      </span>
    </button>
  );
}
