"use client";

import { Download, FileUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatStrip } from "@/components/ui/StatStrip";
import { readTable, useStockTexts, valueOf } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { Link } from "@/i18n/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import type { TenantOutcome } from "@/lib/convex/ledgerState";
import { useQueries, useQuery } from "@/lib/convex/react";
import { jobImportRefs, packJobRefs } from "@/lib/convex/stockApi";
import { downloadCsv, toCsv } from "@/lib/csv";
import { ROUTES } from "@/lib/navigation";
import { palletJobPath } from "@/lib/storageMapPaths";
import {
  MAX_JOB_ROWS,
  MAX_ROWS_A_CALL,
  oneEach,
  readJobTable,
  type JobRow,
} from "../../../convex/model/stock/jobRows";
import { ImportDiff } from "./ImportDiff";
import { ForYouList, ImportHistory } from "./ImportHistory";
import { useDayWords } from "./useDayWords";
import { useJobImport, type ForYou, type JobImport } from "./useJobImport";

const COLUMNS = [
  "number",
  "customer",
  "product",
  "productCode",
  "ordered",
  "perPallet",
  "deliveryOn",
] as const;

/** A file that was read, before anything of it is saved. */
interface Chosen {
  readonly name: string;
  readonly rows: readonly JobRow[];
  readonly forYou: readonly ForYou[];
  /** Rows that stand twice with the same words. */
  readonly repeated: number;
}

/** Jobs of another system come in from a file. */
export function ImportJobs() {
  const t = useTranslations("PalletsOffice");
  const mayPlan = useCan("stock", "planWork");
  const { errorText } = useStockTexts();
  return (
    <PageContainer>
      <PageHeader
        title={t("import.title")}
        backFallbackHref={ROUTES.palletJobs}
      />
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) =>
          mayPlan ? (
            <Import key={warehouseId} warehouseId={warehouseId} />
          ) : (
            <ErrorNotice message={errorText("NOT_ALLOWED")} />
          )
        }
      </QueryGate>
    </PageContainer>
  );
}

function Import({ warehouseId }: { readonly warehouseId: string }) {
  const run = useJobImport(warehouseId);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const step = useWorkflowStep("jobFile", "job-file", chosen !== null, () =>
    setChosen(null),
  );
  if (run.job) return <Progress warehouseId={warehouseId} run={run} />;
  if (chosen && step.active)
    return (
      <Preview
        warehouseId={warehouseId}
        file={chosen}
        onOther={() => step.back()}
        onSave={(forYou) =>
          step.complete(() => run.start(chosen.name, chosen.rows, forYou))
        }
      />
    );
  return (
    <div className="space-y-4">
      <Choose
        onChosen={(file) => {
          setChosen(file);
          step.enter();
        }}
      />
      <Differences warehouseId={warehouseId} />
      <ImportHistory warehouseId={warehouseId} />
    </div>
  );
}

function Choose({ onChosen }: { readonly onChosen: (file: Chosen) => void }) {
  const t = useTranslations("PalletsOffice.import");
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string>();

  async function open(file: File | undefined) {
    if (!file) return;
    setProblem(undefined);
    const read = await readTable(file);
    if ("problem" in read) return setProblem(t(read.problem));
    const table = readJobTable(read.text);
    if (!table) return setProblem(t("noColumns"));
    const all = table.rows.length + table.unread.length;
    if (!all) return setProblem(t("nothing"));
    if (all > MAX_JOB_ROWS)
      return setProblem(t("tooMany", { most: MAX_JOB_ROWS }));
    const { rows, twice, repeated } = oneEach(table.rows);
    onChosen({
      name: file.name,
      rows,
      repeated,
      forYou: [
        ...table.unread.map(({ ref, number, problem }) => ({
          ref,
          number,
          ...problem,
        })),
        ...twice.map(({ ref, number }) => ({
          ref,
          number,
          code: "IMPORT_TWICE",
        })),
      ].sort((a, b) => a.ref - b.ref),
    });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          type="file"
          accept=".csv,.tsv,.txt,.xlsx,.xls,text/csv,text/plain,text/tab-separated-values"
          aria-label={t("file")}
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            void open(event.target.files?.[0]);
            // The same file can be chosen again after it was corrected.
            event.target.value = "";
          }}
        />
        <Button type="button" onClick={() => input.current?.click()}>
          <FileUp aria-hidden="true" />
          {t("file")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            downloadCsv(
              t("templateName"),
              toCsv(
                COLUMNS.map((name) => t(`columns.${name}`)),
                [],
              ),
            )
          }
        >
          <Download aria-hidden="true" />
          {t("template")}
        </Button>
      </div>
      <ErrorNotice message={problem ?? null} />
    </div>
  );
}

type Check = NonNullable<RefValue<typeof jobImportRefs.check>>;
type Item = Check["items"][number];

/** What the server would do with every row, asked in parts. */
function useChecked(warehouseId: string, rows: readonly JobRow[]) {
  const requests = useMemo(
    () =>
      Object.fromEntries(
        Array.from(
          { length: Math.ceil(rows.length / MAX_ROWS_A_CALL) },
          (_, i) => [
            String(i),
            {
              query: jobImportRefs.check,
              args: {
                warehouseId,
                rows: rows.slice(
                  i * MAX_ROWS_A_CALL,
                  (i + 1) * MAX_ROWS_A_CALL,
                ),
              },
            },
          ],
        ),
      ),
    [rows, warehouseId],
  );
  const answers = useQueries(requests as never) as Record<
    string,
    TenantOutcome<Check> | Error | undefined
  >;
  const parts = Object.keys(requests).map((key) => answers[key]);
  const failed = parts.find((part) => part instanceof Error);
  if (failed) throw failed;
  return {
    checking: parts.some((part) => part === undefined),
    denied: parts.some((part) => part && "ok" in part && !part.ok),
    items: parts.flatMap((part): Item[] =>
      part && "ok" in part && part.ok ? [...part.value.items] : [],
    ),
  };
}

function Preview({
  warehouseId,
  file,
  onOther,
  onSave,
}: {
  readonly warehouseId: string;
  readonly file: Chosen;
  readonly onOther: () => void;
  readonly onSave: (forYou: ForYou[]) => void;
}) {
  const t = useTranslations("PalletsOffice.import");
  const { errorText } = useStockTexts();
  const { checking, denied, items } = useChecked(warehouseId, file.rows);
  const added = items.filter((item) => item.kind === "NEW");
  const changed = items.filter((item) => item.kind === "CHANGED");
  const same = items.filter((item) => item.kind === "SAME");
  const kept = [...changed, ...same].filter((item) => item.kept?.length);
  const waits = added.filter((item) => item.waits).length;
  const skipped: ForYou[] = items.flatMap((item) =>
    item.problem
      ? [{ ref: item.ref, number: item.number, ...item.problem }]
      : [],
  );
  const forYou = [...file.forYou, ...skipped].sort((a, b) => a.ref - b.ref);
  const saves = added.length + changed.length;
  // Its values are known from now on, so that the next file can change them.
  const tells = same.some((item) => item.tells);

  return (
    <div className="space-y-3">
      <p className="text-xs wrap-anywhere text-muted">{file.name}</p>
      {denied ? <ErrorNotice message={errorText("NOT_ALLOWED")} /> : null}
      {checking ? (
        <p role="status" className="text-sm">
          {t("checking", { count: file.rows.length })}
        </p>
      ) : (
        <>
          <StatStrip
            label={t("title")}
            items={(
              [
                ["added", added.length],
                ["changed", changed.length],
                ["same", same.length + file.repeated],
                ["person", forYou.length],
              ] as const
            ).map(([name, value]) => ({
              id: name,
              label: t(`count.${name}`),
              value,
            }))}
          />
          {waits ? (
            <p className="text-xs text-muted">
              {t("count.waits", { count: waits })}
            </p>
          ) : null}
          {forYou.length ? (
            <Disclosure
              defaultOpen
              plain
              label={t("person")}
              badge={forYou.length}
            >
              <ForYouList rows={forYou} />
            </Disclosure>
          ) : null}
          {changed.length ? (
            <Disclosure plain label={t("changed")} badge={changed.length}>
              <Values items={changed} of="changes" />
            </Disclosure>
          ) : null}
          {kept.length ? (
            <Disclosure plain label={t("kept")} badge={kept.length}>
              <Values items={kept} of="kept" />
            </Disclosure>
          ) : null}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={checking || denied || !(saves || tells)}
          // The server lists the rows it does not save itself.
          onClick={() => onSave([...file.forYou])}
        >
          {saves || checking
            ? t("save", { count: saves })
            : t(tells ? "saveSame" : "saveNothing")}
        </Button>
        <Button type="button" variant="ghost" onClick={onOther}>
          {t("other")}
        </Button>
      </div>
    </div>
  );
}

/** Which values of which jobs: what changes, or what stays as it is here. */
function Values({
  items,
  of,
}: {
  readonly items: readonly Item[];
  readonly of: "changes" | "kept";
}) {
  const t = useTranslations("PalletsOffice.import");
  const { full } = useDayWords();
  return (
    <RowList flush>
      {items.map((item) => (
        <ListRow
          key={item.ref}
          title={item.number}
          facts={(item[of] ?? [])
            .map(
              ({ field, value, label }) =>
                `${t(`field.${field}`)} ${
                  label ??
                  (field === "deliveryOn" ? full(String(value)) : value)
                }`,
            )
            .join(" · ")}
        />
      ))}
    </RowList>
  );
}

/** While it saves, when it was stopped, and when it is done. */
function Progress({
  warehouseId,
  run,
}: {
  readonly warehouseId: string;
  readonly run: JobImport;
}) {
  const t = useTranslations("PalletsOffice.import");
  const { job, state, failure } = run;
  const { done, rows, forYou, importId } = job!;
  const [saved] =
    valueOf(
      useQuery(
        jobImportRefs.recent,
        importId ? ({ warehouseId, importId } as never) : "skip",
      ),
    ) ?? [];
  const waiting = forYou.length + (saved?.skippedCount ?? 0);
  const finished = done >= rows.length;
  const busy = state !== "idle";
  const all = [...forYou, ...(saved?.skipped ?? [])].sort(
    (a, b) => a.ref - b.ref,
  );
  const text = t(finished ? "done" : "progress", {
    done,
    total: rows.length,
  });
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <p role="status" className="text-sm font-medium">
          {text}
        </p>
        <div
          role="meter"
          aria-label={text}
          aria-valuemin={0}
          aria-valuemax={rows.length}
          aria-valuenow={done}
          className="h-1.5 overflow-hidden rounded-full bg-data-track"
        >
          <div
            className="h-full rounded-full bg-data-1"
            style={{ width: `${(done / (rows.length || 1)) * 100}%` }}
          />
        </div>
        {saved ? (
          <p className="text-xs text-muted">
            {t("sums", {
              added: saved.added,
              changed: saved.changed,
              same: saved.same,
            })}
          </p>
        ) : null}
      </div>
      {!finished && !busy && !failure ? (
        <Notice tone="warning" title={t("stopped")} />
      ) : null}
      {failure ? <Notice tone="danger" role="alert" title={failure} /> : null}
      {all.length ? (
        <Disclosure defaultOpen plain label={t("person")} badge={waiting}>
          <ForYouList rows={all} />
        </Disclosure>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {finished ? (
          <>
            <Button asChild>
              <Link href={ROUTES.palletJobs}>{t("toJobs")}</Link>
            </Button>
            <Button type="button" variant="ghost" onClick={run.clear}>
              {t("other")}
            </Button>
          </>
        ) : busy ? (
          <Button
            type="button"
            variant="outline"
            disabled={state === "stopping"}
            onClick={run.stop}
          >
            {t("stop")}
          </Button>
        ) : (
          <>
            <Button type="button" onClick={run.goOn}>
              {t("goOn")}
            </Button>
            <Button type="button" variant="ghost" onClick={run.clear}>
              {t("forget")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** Open jobs that are not what the last import said, with one tap each. */
function Differences({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsOffice.import");
  const answer = valueOf(
    useQuery(packJobRefs.list, { warehouseId, status: "OPEN" }),
  );
  if (!answer) return null;
  const jobs = answer.items.filter((job) => job.differs.length);
  if (!jobs.length) return null;
  return (
    <Disclosure plain label={t("differences")} badge={jobs.length}>
      <RowList flush>
        {jobs.map((job) => (
          <ListRow
            key={job.id}
            title={
              <Link
                href={palletJobPath(job.id)}
                className="text-link focus-ring"
              >
                {job.number}
              </Link>
            }
            footer={<ImportDiff warehouseId={warehouseId} job={job} mayPlan />}
          />
        ))}
      </RowList>
    </Disclosure>
  );
}
