"use client";

import {
  CircleAlert,
  Equal,
  Info,
  Pencil,
  TriangleAlert,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice } from "@/components/ui/Notice";
import { TextLink } from "@/components/ui/TextLink";
import { settingsPath } from "@/lib/hrSettingsSections";
import { HR_CODES } from "@/lib/navigation";
import { cn } from "@/lib/utils";

import { PROFILE_COLUMNS } from "../../../../convex/model/hr/employeeCsv";
import { formatBusinessDate } from "../format";
import { useHrError } from "../HrShared";
import {
  partsOf,
  type FilePart,
  type PeopleFile,
  type RowProblem,
} from "./peopleFile";
import {
  CHOICE_WORDS,
  headerOf,
  type FileLocale,
  type PersonColumn,
} from "./peopleWords";
import {
  useFileCheck,
  type CheckedPerson,
  type FileCheck,
} from "./useFileCheck";

/** Rows named one by one before the rest is a number. */
const ROWS_NAMED = 12;
const PEOPLE_SHOWN = 50;

/** What a chosen file would do, and what has to be corrected first. */
export function FilePreview({
  name,
  file,
  onOther,
  onSave,
}: {
  readonly name: string;
  readonly file: PeopleFile;
  readonly onOther: () => void;
  readonly onSave: (parts: readonly FilePart<CheckedPerson>[]) => void;
}) {
  const t = useTranslations("Hr.peopleFile");
  const check = useFileCheck(file);
  const { checking, denied, people, problems } = check;
  const added = people.filter(({ action }) => action === "CREATE");
  const changed = people.filter(({ action }) => action === "UPDATE");
  const saves = added.length + changed.length;
  const wrong = problems.length > 0;
  return (
    <div className="max-w-3xl space-y-5">
      <p className="text-xs wrap-anywhere text-muted">{name}</p>
      {checking ? (
        <p role="status" className="text-sm">
          {t("checking", { count: file.people.length })}
        </p>
      ) : denied ? (
        <ErrorNotice message={t("denied")} />
      ) : (
        <>
          <Outcome check={check} />
          <Problems file={file} problems={problems} />
        </>
      )}
      <ReadNotes file={file} bareLineIds={check.bareLineIds} />
      {checking || denied ? null : (
        <div>
          <PeopleGroup label={t("newPeople")} people={added} />
          <PeopleGroup label={t("changedPeople")} people={changed} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {wrong || denied ? null : (
          <Button
            type="button"
            disabled={checking || saves === 0}
            onClick={() =>
              onSave(
                // Who stays the same needs no part of the work.
                partsOf(
                  file.columns,
                  people.filter(({ action }) => action !== "SAME"),
                ),
              )
            }
          >
            {checking || saves > 0
              ? t("save", { count: checking ? file.people.length : saves })
              : t("nothing")}
          </Button>
        )}
        <Button
          type="button"
          variant={wrong ? "default" : "ghost"}
          onClick={onOther}
        >
          {t("other")}
        </Button>
      </div>
    </div>
  );
}

const OUTCOMES = ["CREATE", "UPDATE", "SAME", "WRONG"] as const;
const LOOK: Readonly<
  Record<
    (typeof OUTCOMES)[number],
    { readonly icon: LucideIcon; readonly ink: string; readonly part: string }
  >
> = {
  CREATE: { icon: UserPlus, ink: "text-link", part: "bg-data-1" },
  UPDATE: { icon: Pencil, ink: "text-data-2", part: "bg-data-2" },
  SAME: {
    icon: Equal,
    ink: "text-muted",
    part: "bg-data-track inset-ring inset-ring-data-1/60",
  },
  WRONG: {
    icon: CircleAlert,
    ink: "text-danger",
    part: "bg-[repeating-linear-gradient(135deg,var(--token-danger)_0_4px,transparent_4px_6px)] inset-ring inset-ring-danger",
  },
};

/** Everybody in the file as one bar, with the numbers under it. */
function Outcome({
  check: { people, problems },
}: {
  readonly check: FileCheck;
}) {
  const t = useTranslations("Hr.peopleFile");
  const count = (action: CheckedPerson["action"]) =>
    people.filter((person) => person.action === action).length;
  const counts = {
    CREATE: count("CREATE"),
    UPDATE: count("UPDATE"),
    SAME: count("SAME"),
    WRONG: new Set(problems.map(({ row }) => row)).size,
  };
  return (
    <div className="space-y-2">
      <span aria-hidden="true" className="flex h-2.5 gap-0.5">
        {OUTCOMES.filter((name) => counts[name] > 0).map((name) => (
          <span
            key={name}
            className={cn(
              "min-w-[5px] basis-0 rounded-[3px] forced-colors:border forced-colors:border-[CanvasText]",
              LOOK[name].part,
            )}
            style={{ flexGrow: counts[name] }}
          />
        ))}
      </span>
      <ul
        aria-label={t("counts.label")}
        className="flex flex-wrap gap-x-7 gap-y-2"
      >
        {OUTCOMES.filter((name) => name !== "WRONG" || counts.WRONG > 0).map(
          (name) => {
            const { icon: Icon, ink } = LOOK[name];
            return (
              <li key={name} className="min-w-12">
                <span className="flex items-center gap-1 text-lg leading-6 font-semibold text-text tabular-nums">
                  <Icon aria-hidden="true" className={cn("size-[18px]", ink)} />
                  {counts[name]}
                </span>{" "}
                <span className="block text-xs leading-[1.125rem] text-muted">
                  {t(`counts.${name}`)}
                </span>
              </li>
            );
          },
        )}
      </ul>
    </div>
  );
}

/** The same thing to correct in several rows is said once. */
function grouped(problems: readonly RowProblem[]) {
  const groups = new Map<string, RowProblem & { readonly rows: number[] }>();
  for (const problem of problems) {
    const key = JSON.stringify([problem.code, problem.column, problem.value]);
    const group = groups.get(key);
    if (group === undefined)
      groups.set(key, { ...problem, rows: [problem.row] });
    else if (!group.rows.includes(problem.row)) group.rows.push(problem.row);
  }
  return [...groups.values()];
}

/** Columns whose choices are kept on a settings page. */
const LISTS: Partial<Record<PersonColumn, string>> = {
  department: settingsPath("organization"),
  position: settingsPath("organization"),
  level: settingsPath("organization"),
  branch_no: settingsPath("branches"),
};

function Problems({
  file,
  problems,
}: {
  readonly file: PeopleFile;
  readonly problems: readonly RowProblem[];
}) {
  const t = useTranslations("Hr.peopleFile");
  const text = useProblemText(file);
  const { permissions } = useHrAccess();
  if (problems.length === 0) return null;
  return (
    <section aria-label={t("wrong")} className="space-y-1">
      <h2 className="text-sm font-semibold text-danger">{t("wrong")}</h2>
      <p className="text-xs text-muted">{t("wrongHint")}</p>
      <ul className="divide-y divide-border">
        {grouped(problems).map(({ rows, ...problem }) => {
          const list =
            problem.column !== undefined &&
            ["REFERENCE_NOT_FOUND", "ORG_REFERENCE_UNAVAILABLE"].includes(
              problem.code,
            ) &&
            permissions.includes(HR_CODES.rules)
              ? LISTS[problem.column]
              : undefined;
          // About the columns, not about one person.
          const whole = problem.code === "PRIVATE_ACCESS_REQUIRED";
          return (
            <li
              key={JSON.stringify([
                problem.code,
                problem.column,
                problem.value,
              ])}
              className="py-2 text-sm leading-5 sm:flex sm:gap-4"
            >
              {whole ? null : (
                <span className="block shrink-0 font-semibold text-text tabular-nums sm:w-28">
                  {t("row", {
                    count: rows.length,
                    rows: rows.slice(0, ROWS_NAMED).join(", "),
                  })}
                  {rows.length > ROWS_NAMED
                    ? ` ${t("moreRows", { count: rows.length - ROWS_NAMED })}`
                    : null}
                </span>
              )}
              <span className="min-w-0 flex-1 wrap-anywhere text-text">
                {text(problem)}{" "}
                {list === undefined ? null : (
                  // Beside this page: the check here follows what is added.
                  <TextLink href={list} target="_blank" className="min-h-0">
                    {t("openList")}
                  </TextLink>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const PLAIN_PROBLEMS = [
  "EMPLOYEE_CODE_ZEROS",
  "CSV_CODE_TWICE",
  "TOO_MANY_CELLS",
  "LETTERS_LOST",
  "NUMBER_SHORTENED",
  "DATE_SHORT_YEAR",
  "DATE_MONTH_FIRST",
  "DATE_NUMBER",
  "DATE_UNREAD",
] as const;
const isPlain = (code: string): code is (typeof PLAIN_PROBLEMS)[number] =>
  (PLAIN_PROBLEMS as readonly string[]).includes(code);

/** What is wrong and what to do, with the name the column has in the file. */
function useProblemText(file: PeopleFile) {
  const t = useTranslations("Hr.peopleFile.problem");
  const error = useHrError();
  const locale = useLocale() as FileLocale;
  const { sites } = useHrAccess();
  return ({ code, column, value = "" }: RowProblem): string => {
    const name = column === undefined ? "" : headerOf(column, locale);
    if (isPlain(code)) return t(code, { column: name, value });
    switch (code) {
      case "REFERENCE_NOT_FOUND":
        return column === "site_code"
          ? t("siteNotThere", {
              column: name,
              value,
              choices: sites.map((site) => site.code).join(", "),
            })
          : t(
              column === "supervisor_code" ? "supervisorNotThere" : "notThere",
              { column: name, value },
            );
      case "ORG_REFERENCE_UNAVAILABLE":
        return t("switchedOff", { column: name, value });
      case "VALUE_REQUIRED":
      case "DEPARTMENT_REQUIRED":
      case "POSITION_REQUIRED":
        return t("empty", { column: name });
      case "VALUE_INVALID":
        return t("choice", {
          column: name,
          value,
          choices: Object.values((column && CHOICE_WORDS[column]) ?? {})
            .map((words) => words[locale])
            .join(", "),
        });
      case "PRIVATE_ACCESS_REQUIRED":
        return t("PRIVATE_ACCESS_REQUIRED", {
          columns: file.columns
            .filter((item) => item in PROFILE_COLUMNS)
            .map((item) => headerOf(item, locale))
            .join(", "),
        });
      default:
        return [name, error(code)].filter(Boolean).join(": ");
    }
  };
}

/** What was put right on the way in, and what was left out. */
function ReadNotes({
  file,
  bareLineIds,
}: {
  readonly file: PeopleFile;
  readonly bareLineIds: readonly string[];
}) {
  const t = useTranslations("Hr.peopleFile");
  const locale = useLocale();
  const note = (key: string, icon: LucideIcon, text: ReactNode) => {
    const Icon = icon;
    return (
      <li key={key} className="flex gap-2">
        <Icon
          aria-hidden="true"
          className={cn(
            "mt-0.5 size-4 shrink-0",
            icon === TriangleAlert ? "text-warning" : "text-muted",
          )}
        />
        <span className="min-w-0 wrap-anywhere">{text}</span>
      </li>
    );
  };
  const notes = [
    ...(file.ignored.length > 0
      ? [
          note(
            "ignored",
            TriangleAlert,
            t("ignored", { columns: file.ignored.join(", ") }),
          ),
        ]
      : []),
    ...(file.bareCodes.length > 0
      ? [
          note(
            "codes",
            TriangleAlert,
            t("bareCodes", { codes: file.bareCodes.join(", ") }),
          ),
        ]
      : []),
    ...(bareLineIds.length > 0
      ? [
          note(
            "line",
            TriangleAlert,
            t("bareLineIds", {
              count: bareLineIds.length,
              ids: bareLineIds.slice(0, 3).join(", "),
            }),
          ),
        ]
      : []),
    ...file.changes.map(({ kind, count, from, to }) =>
      note(
        kind,
        Info,
        t(`changes.${kind}`, {
          count,
          from,
          to: kind === "dates" ? formatBusinessDate(to, locale) : to,
        }),
      ),
    ),
    ...(file.example ? [note("example", Info, t("example"))] : []),
  ];
  return notes.length === 0 ? null : (
    <ul
      aria-label={t("read")}
      className="space-y-1 text-sm leading-5 text-text"
    >
      {notes}
    </ul>
  );
}

function PeopleGroup({
  label,
  people,
}: {
  readonly label: string;
  readonly people: readonly CheckedPerson[];
}) {
  const t = useTranslations("Hr.peopleFile");
  const locale = useLocale() as FileLocale;
  if (people.length === 0) return null;
  return (
    <Disclosure plain label={label} badge={people.length}>
      <RowList flush aria-label={label}>
        {people.slice(0, PEOPLE_SHOWN).map((person) => (
          <ListRow
            key={person.row}
            title={person.name === "" ? person.code : person.name}
            facts={[
              ...(person.name === "" ? [] : [person.code]),
              ...(person.action === "CREATE"
                ? [person.cells.position, person.cells.department]
                : person.fields.map((column) => headerOf(column, locale))),
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        ))}
      </RowList>
      {people.length > PEOPLE_SHOWN ? (
        <p className="pt-2 text-xs text-muted">
          {t("morePeople", { count: people.length - PEOPLE_SHOWN })}
        </p>
      ) : null}
    </Disclosure>
  );
}
