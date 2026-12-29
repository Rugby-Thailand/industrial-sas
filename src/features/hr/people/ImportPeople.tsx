"use client";

import { CircleCheck, Download, FileUp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { downloadCsv } from "@/lib/csv";
import { HR_CODES } from "@/lib/navigation";
import { readTable } from "@/lib/tableFile";
import { cn } from "@/lib/utils";

import { orgItems, type MasterRow } from "../HrOrgShared";
import { FilePreview } from "./FilePreview";
import {
  MAX_PEOPLE,
  readPeopleFile,
  type FileProblem,
  type PeopleFile,
} from "./peopleFile";
import { templateText } from "./peopleList";
import { headerOf, type FileLocale, type PersonColumn } from "./peopleWords";
import { usePeopleImport, type ImportRun } from "./usePeopleImport";

const STEP = "people-file";

interface Chosen {
  readonly name: string;
  readonly file: PeopleFile;
}

/**
 * Many people at once from a spreadsheet: choose the file, see what it would
 * do, save. Nothing is saved while one row is wrong.
 */
export function ImportPeople({ onDone }: { readonly onDone: () => void }) {
  const t = useTranslations("Hr.peopleFile");
  const importing = usePeopleImport();
  const { run } = importing;
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const step = useWorkflowStep("peopleFile", STEP, chosen !== null, () =>
    setChosen(null),
  );
  const unfinished = run !== null && run.done < run.parts.length;
  const draft = useNavigationDraft({
    dirty: chosen !== null || unfinished,
    pending: unfinished && run.stopped === null,
    discard: () => {
      setChosen(null);
      importing.clear();
    },
    discardDescription: t("leave"),
    // Between the steps of this page nothing is lost: the file is still there.
    workflowScope: STEP,
  });
  const choose = (next: Chosen) => {
    setChosen(next);
    step.enter();
  };

  if (run !== null)
    return (
      <Saving
        run={run}
        onGoOn={importing.goOn}
        onCheck={() => {
          const { name, file } = run;
          importing.clear();
          choose({ name, file });
        }}
        onOther={importing.clear}
        onDone={() => draft.settle(onDone)}
      />
    );
  if (chosen !== null && step.active)
    return (
      <FilePreview
        name={chosen.name}
        file={chosen.file}
        onOther={() => step.back()}
        onSave={(parts) =>
          step.complete(() => importing.start(chosen.name, chosen.file, parts))
        }
      />
    );
  return <ChooseFile onChosen={choose} />;
}

/** The text of a file that cannot be used at all. */
function useFileProblem() {
  const t = useTranslations("Hr.peopleFile.file");
  const locale = useLocale() as FileLocale;
  return (
    problem:
      FileProblem | { readonly code: "tooLarge" | "notText" | "unreadable" },
  ) =>
    t(problem.code, {
      column: headerOf(
        problem.code === "TWO_COLUMNS" ? problem.column : "employee_code",
        locale,
      ),
      count: problem.code === "TOO_MANY" ? problem.count : 0,
      most: MAX_PEOPLE,
    });
}

function ChooseFile({
  onChosen,
}: {
  readonly onChosen: (chosen: Chosen) => void;
}) {
  const t = useTranslations("Hr.peopleFile");
  const locale = useLocale() as FileLocale;
  const access = useHrAccess();
  const personal = useHrCan(HR_CODES.privateManage);
  const say = useFileProblem();
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(0);
  // A file still being read when the page is left opens nothing.
  useEffect(
    () => () => {
      latest.current += 1;
    },
    [],
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [over, setOver] = useState(false);
  // A company that has departments or positions wants them for everybody.
  const has = (outcome: Parameters<typeof orgItems>[0]) =>
    orgItems<MasterRow>(outcome)?.some((row) => row.status === "ACTIVE") ??
    false;
  const departments = has(useQuery(hrRefs.departmentOptions, {}));
  const positions = has(useQuery(hrRefs.positionOptions, {}));
  const needed: readonly PersonColumn[] = [
    "employee_code",
    "display_name",
    "site_code",
    "start_date",
    ...(departments ? (["department"] as const) : []),
    ...(positions ? (["position"] as const) : []),
  ];

  async function open(chosen: File | undefined) {
    if (chosen === undefined) return;
    const turn = ++latest.current;
    setProblem(null);
    setReading(true);
    // Another program can hold it, or it is no longer where it was.
    const table = await readTable(chosen).catch(
      () => ({ problem: "unreadable" }) as const,
    );
    // Another file was chosen meanwhile, or the page was left.
    if (turn !== latest.current) return;
    setReading(false);
    if ("problem" in table) return setProblem(say({ code: table.problem }));
    const file = readPeopleFile(table.text, table.encoding, access.sites);
    if ("code" in file) return setProblem(say(file));
    onChosen({ name: chosen.name, file });
  }
  const drag = (on: boolean) => (event: DragEvent) => {
    event.preventDefault();
    setOver(on);
  };

  return (
    <div className="max-w-xl space-y-5">
      <ol className="space-y-3 text-sm leading-5 text-text">
        <Step number={1}>
          <Button
            type="button"
            variant="ghost"
            className="-my-1 -ml-3 text-link dense:my-0"
            onClick={() =>
              downloadCsv(
                t("templateName"),
                templateText(locale, personal, {
                  site: access.sites[0]?.code ?? "",
                  today: access.today ?? "",
                }),
              )
            }
          >
            <Download aria-hidden="true" />
            {t("template")}
          </Button>
        </Step>
        <Step number={2}>
          <p className="pt-1">{t("steps.fill")}</p>
          <p className="text-xs leading-[1.125rem] text-muted">
            {t("steps.needs", {
              columns: needed
                .map((column) => headerOf(column, locale))
                .join(", "),
            })}
          </p>
        </Step>
        <Step number={3}>
          <p className="pt-1">{t("steps.csv")}</p>
          <p className="text-xs leading-[1.125rem] text-muted">
            {t("steps.known")}
          </p>
        </Step>
      </ol>
      <div
        onDragOver={drag(true)}
        onDragLeave={drag(false)}
        onDrop={(event) => {
          drag(false)(event);
          void open(event.dataTransfer.files[0]);
        }}
        className={cn(
          "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-dashed border-border-strong/60 p-4 transition-colors pointer-coarse:border-0 pointer-coarse:p-0",
          over && "border-link bg-accent-surface",
        )}
      >
        <input
          ref={input}
          type="file"
          accept=".csv,.tsv,.txt,.xlsx,.xls,text/csv,text/plain,text/tab-separated-values"
          aria-label={t("choose")}
          hidden
          onChange={(event) => {
            void open(event.target.files?.[0]);
            // The same file can be chosen again after it was corrected.
            event.target.value = "";
          }}
        />
        <Button
          type="button"
          disabled={reading}
          onClick={() => input.current?.click()}
        >
          <FileUp aria-hidden="true" />
          {t("choose")}
        </Button>
        <span className="text-sm text-muted pointer-coarse:hidden">
          {t("drop")}
        </span>
      </div>
      {reading ? (
        <p role="status" className="text-sm">
          {t("reading")}
        </p>
      ) : null}
      <ErrorNotice message={problem} />
    </div>
  );
}

function Step({
  number,
  children,
}: {
  readonly number: number;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden="true"
        className="mt-1 grid size-6 shrink-0 place-items-center rounded-full bg-raised text-xs font-semibold text-muted"
      >
        {number}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

/** While the parts are saved, when one was not, and when all are. */
function Saving({
  run,
  onGoOn,
  onCheck,
  onOther,
  onDone,
}: {
  readonly run: ImportRun;
  readonly onGoOn: () => void;
  readonly onCheck: () => void;
  readonly onOther: () => void;
  readonly onDone: () => void;
}) {
  const t = useTranslations("Hr.peopleFile");
  const { parts, done: saved, stopped, created, updated } = run;
  const count = (list: ImportRun["parts"]) =>
    list.reduce((sum, { people }) => sum + people.length, 0);
  const total = count(parts);
  const done = count(parts.slice(0, saved));
  const finished = saved === parts.length;
  const text = finished
    ? t("saved", { count: created + updated })
    : t(stopped === null ? "saving" : "stopped", { done, total });
  return (
    <div className="max-w-xl space-y-4">
      <div className="space-y-1.5">
        <p
          role="status"
          className="flex items-center gap-2 text-sm font-semibold text-text"
        >
          {finished ? (
            <CircleCheck aria-hidden="true" className="size-5 text-success" />
          ) : null}
          {text}
        </p>
        <div
          role="progressbar"
          aria-label={text}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          className="h-2.5 overflow-hidden rounded-[3px] bg-data-track"
        >
          <div
            className="h-full bg-data-1 transition-[width] motion-reduce:transition-none"
            style={{ width: `${(done / total) * 100}%` }}
          />
        </div>
        {finished ? (
          <p className="text-xs text-muted">
            {t("savedFacts", { created, updated })}
          </p>
        ) : null}
      </div>
      {stopped === null ? null : (
        <Notice
          tone={stopped.kind === "UNCERTAIN" ? "warning" : "danger"}
          role="alert"
          title={
            stopped.changed.length > 0
              ? t("changedSince", {
                  names: stopped.changed.slice(0, 3).join(", "),
                  more: Math.max(0, stopped.changed.length - 3),
                })
              : t(
                  stopped.kind === "UNCERTAIN"
                    ? "uncertain"
                    : stopped.kind === "DENIED"
                      ? "denied"
                      : "refused",
                )
          }
        />
      )}
      <div className="flex flex-wrap gap-2">
        {finished ? (
          <>
            <Button type="button" onClick={onDone}>
              {t("toList")}
            </Button>
            <Button type="button" variant="ghost" onClick={onOther}>
              {t("other")}
            </Button>
          </>
        ) : stopped?.kind === "UNCERTAIN" ? (
          <Button type="button" onClick={onGoOn}>
            {t("goOn")}
          </Button>
        ) : stopped?.kind === "REFUSED" ? (
          <Button type="button" onClick={onCheck}>
            {t("checkAgain")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
