"use client";

import { CircleCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { CursorPagination } from "@/components/system/CursorPagination";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";
import { cn } from "@/lib/utils";

import {
  COUNTED_TYPES,
  type CountedType,
} from "../../../../convex/model/hr/leaveStart";
import {
  HrPagedState,
  HrSearchField,
  useHrPagedQuery,
  type HrPageRow,
} from "../HrPagedList";
import { HrInlineError } from "../HrShared";
import { useHrWrite } from "../useHrWrite";
import { SaveBar } from "./SaveBar";
import { useSettingsWords } from "./useSettingsWords";

type Person = HrPageRow<typeof hrRefs.leaveUsed>;
type Column = CountedType | "brought";
/** What was typed for one person, kept while HR searches and turns pages. */
interface Typed {
  readonly person: Person;
  readonly text: Partial<Record<Column, string>>;
}
/** People one save may hold. */
const MAX_SAVED = 50;

const savedText = (person: Person, column: Column) =>
  column === "brought"
    ? person.brought === 0
      ? ""
      : String(person.brought)
    : String(person[column]?.value ?? "");
const textOf = (person: Person, typed: Typed | undefined, column: Column) =>
  typed?.text[column] ?? savedText(person, column);
const numberOf = (text: string) => (text.trim() === "" ? 0 : Number(text));

/** The most days this cell takes; days brought over add to the annual ones. */
function mostOf(person: Person, typed: Typed | undefined, column: Column) {
  if (column === "brought") return 366;
  const extra =
    column === "ANNUAL"
      ? numberOf(textOf(person, typed, "brought")) - person.brought
      : 0;
  return (person[column]?.most ?? 0) + (Number.isFinite(extra) ? extra : 0);
}
function wrongCell({ person, text }: Typed, typed: Typed): Column | undefined {
  return (Object.keys(text) as Column[]).find((column) => {
    const value = numberOf(text[column]!);
    return (
      // Emptied is no number, and nobody meant 0 by it.
      (column !== "brought" && text[column]!.trim() === "") ||
      !Number.isInteger(value * 2) ||
      value < 0 ||
      value > mostOf(person, typed, column)
    );
  });
}

/**
 * Days used before the app counted, a line per person. Nobody has to fill it
 * in: an empty field stays "not counted" until HR says a number, also 0.
 */
export function LeaveUsed() {
  const { t: page, date } = useSettingsWords();
  const t = useTranslations("Hr.leaveSettings.used");
  const id = useId();
  const [search, setSearch] = useState("");
  const [typed, setTyped] = useState<ReadonlyMap<string, Typed>>(new Map());
  const [brought, setBrought] = useState(false);
  const { view, paging } = useHrPagedQuery(
    hrRefs.leaveUsed,
    search === "" ? {} : { search },
    "leave-used",
  );
  const save = useMutation(hrRefs.saveLeaveUsed);
  const write = useHrWrite("leave-used");
  const all = [...typed.values()];
  useDraftGuard(all.length > 0, () => setTyped(new Map()), write.pending);

  const type = (
    now: ReadonlyMap<string, Typed>,
    person: Person,
    column: Column,
    text: string,
  ) => {
    const next = new Map(now);
    const before = next.get(person.id);
    // The version that was on screen when typing began.
    const kept = before?.person ?? person;
    const fields = { ...before?.text, [column]: text };
    // An emptied field is no answer; a number once saved can only be changed.
    if (text.trim() === savedText(kept, column)) delete fields[column];
    if (Object.keys(fields).length === 0) next.delete(person.id);
    else next.set(person.id, { person: kept, text: fields });
    return next;
  };
  const change = (person: Person, column: Column, text: string) => {
    if (write.state.kind !== "IDLE") write.reset();
    setTyped((now) => type(now, person, column, text));
  };
  const blanksOf = (people: readonly Person[]) =>
    people.flatMap((person) =>
      COUNTED_TYPES.filter(
        (column) =>
          person[column] !== null &&
          textOf(person, typed.get(person.id), column).trim() === "",
      ).map((column) => ({ person, column })),
    );
  const bad = all
    .map((row) => ({ row, column: wrongCell(row, row) }))
    .find(({ column }) => column !== undefined);
  const settle = (
    sent: readonly Typed[],
    result: Awaited<ReturnType<typeof write.submit>>,
  ) => {
    if (result.kind === "SAVED")
      setTyped((now) => {
        const next = new Map(now);
        for (const { person } of sent) next.delete(person.id);
        return next;
      });
    // Somebody else saved first: start again from what is there now.
    else if (result.kind === "REFUSED" && result.code === "LEAVE_USED_STALE")
      setTyped(new Map());
  };
  const submit = () => {
    const sent = all.slice(0, MAX_SAVED);
    void write
      .submit((requestId) =>
        save({
          requestId,
          rows: sent.map(({ person, text: { brought: more, ...used } }) => ({
            employeeId: person.id,
            expectedVersion: person.version,
            used: Object.fromEntries(
              Object.entries(used).map(([key, text]) => [key, numberOf(text)]),
            ),
            ...(more === undefined ? {} : { brought: numberOf(more) }),
          })),
        }),
      )
      .then((result) => settle(sent, result));
  };
  const columns: readonly Column[] = brought
    ? [...COUNTED_TYPES, "brought"]
    : COUNTED_TYPES;
  const grid = brought
    ? "grid-cols-[minmax(0,1fr)_repeat(4,3rem)]"
    : "grid-cols-[minmax(0,1fr)_repeat(3,3.25rem)]";
  return (
    <form
      noValidate
      className="max-w-3xl space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (all.length > 0 && bad === undefined && !write.locked) submit();
      }}
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <HrSearchField
          id={`${id}-search`}
          label={t("search")}
          value={search}
          onSettled={setSearch}
        />
        <label className="flex items-center gap-2 text-sm leading-6 text-muted">
          <AnimatedToggle
            checked={brought}
            label={t("broughtToggle")}
            onChange={setBrought}
          />
          <span aria-hidden="true">{t("broughtToggle")}</span>
        </label>
      </div>
      <HrPagedState
        view={view}
        refused={(code) => <HrInlineError code={code} />}
      >
        {({ from }, people) => {
          const blanks = blanksOf(people);
          return people.length === 0 ? (
            <p className="flex items-center gap-2 py-2 text-sm leading-6 text-muted">
              <CircleCheck
                aria-hidden="true"
                className="size-5 shrink-0 text-success"
              />
              {t(search === "" ? "nobody" : "noMatch", { date: date(from) })}
            </p>
          ) : (
            <div role="table" aria-label={t("table", { date: date(from) })}>
              <div
                role="row"
                className={cn(
                  "grid items-end gap-x-2 border-b border-border px-1 pb-1 text-xs leading-4 text-muted",
                  grid,
                )}
              >
                <span role="columnheader">
                  {t("before", { date: date(from) })}
                </span>
                {columns.map((column) => (
                  <span
                    key={column}
                    role="columnheader"
                    className="text-center"
                  >
                    {t(`column.${column}`)}
                  </span>
                ))}
              </div>
              {people.map((person) => (
                <div
                  key={person.id}
                  role="row"
                  className={cn(
                    "grid items-center gap-x-2 border-b border-border px-1 py-1.5",
                    grid,
                  )}
                >
                  <span
                    role="rowheader"
                    className="line-clamp-2 min-w-0 text-sm leading-5 wrap-anywhere text-text"
                  >
                    {person.name}
                  </span>
                  {columns.map((column) => (
                    <span key={column} role="cell">
                      <Cell
                        person={person}
                        typed={typed.get(person.id)}
                        column={column}
                        label={`${person.name}, ${t(`column.${column}`)}`}
                        empty={t("notCounted")}
                        disabled={write.locked}
                        onChange={(text) => change(person, column, text)}
                      />
                    </span>
                  ))}
                </div>
              ))}
              {blanks.length > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="-ml-2 text-link"
                  disabled={write.locked}
                  onClick={() => {
                    if (write.state.kind !== "IDLE") write.reset();
                    setTyped((now) =>
                      blanks.reduce(
                        (next, { person, column }) =>
                          type(
                            next,
                            person,
                            column,
                            // What HR typed long ago is confirmed as it is.
                            String(person[column]?.typed ?? 0),
                          ),
                        now,
                      ),
                    );
                  }}
                >
                  {t("zeros")}
                </Button>
              ) : null}
            </div>
          );
        }}
      </HrPagedState>
      <CursorPagination {...paging} label={t("pages")} />
      <SaveBar
        state={write.state}
        onRetry={() => {
          const sent = all.slice(0, MAX_SAVED);
          void write.retry().then((result) => settle(sent, result));
        }}
        problem={
          bad?.column !== undefined
            ? t("over", {
                name: bad.row.person.name,
                what: t(`column.${bad.column}`),
                most: mostOf(bad.row.person, bad.row, bad.column),
              })
            : all.length === 0
              ? page("unchanged")
              : undefined
        }
        note={t("changed", { count: all.length })}
        locked={write.locked}
      />
    </form>
  );
}

function Cell({
  person,
  typed,
  column,
  label,
  empty,
  disabled,
  onChange,
}: {
  readonly person: Person;
  readonly typed: Typed | undefined;
  readonly column: Column;
  readonly label: string;
  /** What an empty field means. */
  readonly empty: string;
  readonly disabled: boolean;
  readonly onChange: (text: string) => void;
}) {
  const cell = column === "brought" ? person.ANNUAL : person[column];
  if (cell == null || cell.fixed)
    return (
      <span className="block text-center text-sm text-muted tabular-nums">
        {cell == null ? "" : savedText(person, column)}
      </span>
    );
  const text = textOf(person, typed, column);
  // Typed before leave had a first day: there may be more days since then.
  const typedBefore = column === "brought" ? undefined : person[column]?.typed;
  return (
    <Input
      type="number"
      inputMode="decimal"
      aria-label={text === "" ? `${label}, ${empty}` : label}
      placeholder={typedBefore === undefined ? "–" : `${typedBefore}+`}
      min={0}
      max={mostOf(person, typed, column)}
      step={0.5}
      value={text}
      disabled={disabled}
      aria-invalid={
        typed !== undefined && wrongCell(typed, typed) === column
          ? true
          : undefined
      }
      className={cn(
        "min-h-9 w-full [appearance:textfield] px-1 py-1 text-center tabular-nums [&::-webkit-inner-spin-button]:appearance-none",
        typed?.text[column] !== undefined && "border-primary",
      )}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
