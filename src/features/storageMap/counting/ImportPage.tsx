"use client";

import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { ListRow } from "@/components/ui/ListRow";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { Textarea } from "@/components/ui/textarea";
import { downloadCsv, toCsv } from "@/lib/csv";
import {
  readRows,
  rowsWithout,
  withRow,
} from "../../../../convex/model/stock/importRows";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Group } from "../parts/Group";
import { useWords } from "../parts/useWords";
import { Meter } from "./CountParts";
import { MainButton } from "../parts/TaskParts";
import { readTable } from "./importFile";
import { progressOf, restOf } from "./importJob";
import { MOST_ROWS, useCheckedRows, type CheckedRow } from "./useCheckedRows";
import { useImportRun, type ImportRun } from "./useImportRun";
import { isText, useKept } from "./useKept";

const SETTINGS = { at: "setup" } as const;
const COLUMNS = [
  "product",
  "pieces",
  "pallets",
  "lot",
  "expires",
  "place",
] as const;

/** The first stock, or a lot of it at once, from a spreadsheet. */
export function ImportPage() {
  const run = useImportRun();
  const { building } = useDesk();
  const [text, setText] = useKept(`import/${building.id}`, "", isText);
  return run.job ? (
    <Progress
      run={run}
      left={readRows(text).length}
      onLeaveOut={(line) => {
        const row = restOf(run.job!, line);
        if (row) setText(withRow(text, row));
        run.leaveOut(line);
      }}
    />
  ) : (
    <Table run={run} text={text} setText={setText} />
  );
}

function Table({
  run,
  text,
  setText,
}: {
  readonly run: ImportRun;
  readonly text: string;
  readonly setText: (text: string) => void;
}) {
  const t = useTranslations("StockCounting.import");
  const words = useWords();
  const id = useId();
  const { errorText } = useStockTexts();
  const [fileProblem, setFileProblem] = useState<string>();
  const [tried, setTried] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const { rows, problems, ready, checking, tooMany, denied } =
    useCheckedRows(text);
  const pallets = ready.reduce((sum, row) => sum + row.pallets, 0);
  const waiting = ready.filter((row) => row.place === undefined);

  async function open(chosen: File | undefined) {
    if (!chosen) return;
    const read = await readTable(chosen);
    if ("text" in read) {
      setText(read.text);
      setFileProblem(undefined);
    } else setFileProblem(t(read.problem));
  }
  const problem =
    fileProblem ??
    (tried && !checking && !ready.length
      ? rows === 0
        ? t("nothing")
        : t("noneReady")
      : undefined);
  return (
    <PanelPage
      title={t("title")}
      parent={SETTINGS}
      onSubmit={() => {
        setTried(true);
        if (ready.length && !checking) {
          run.start(ready.map(({ send }) => send));
          // Rows with a mistake and rows over the limit are still to do.
          setText(rowsWithout(text, new Set(ready.map(({ line }) => line))));
        }
      }}
      foot={
        <MainButton busy={checking && rows > 0}>
          {pallets ? t("add", { count: pallets }) : t("addNone")}
        </MainButton>
      }
    >
      <FormField id={id} label={t("rows")} hint={t("hint")} error={problem}>
        {(control) => (
          <Textarea
            {...control}
            rows={5}
            value={text}
            placeholder={`${COLUMNS.map((name) => t(`column.${name}`)).join(" ; ")}\n${t("sample")}`}
            spellCheck={false}
            autoComplete="off"
            className="min-h-28 font-mono text-xs whitespace-pre"
            onChange={(event) => {
              setText(event.target.value);
              setFileProblem(undefined);
            }}
          />
        )}
      </FormField>
      <div className="flex flex-wrap gap-2 [--button-height:2.25rem]">
        <input
          ref={file}
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values"
          aria-label={t("file")}
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            void open(event.target.files?.[0]);
            // The same file can be chosen again after it was corrected.
            event.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => file.current?.click()}
        >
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
                COLUMNS.map((name) => t(`column.${name}`)),
                [],
              ),
            )
          }
        >
          {t("template")}
        </Button>
        {text ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setText("");
              setTried(false);
            }}
          >
            {t("clear")}
          </Button>
        ) : null}
      </div>
      {denied ? <ErrorNotice message={errorText("NOT_ALLOWED")} /> : null}
      {tooMany ? (
        <Notice tone="warning" title={t("tooMany", { most: MOST_ROWS })} />
      ) : null}
      {rows > 0 ? (
        <p role="status" className="text-sm">
          {checking
            ? t("checking", { count: rows })
            : words.line(
                t("checked", { ready: ready.length, rows }),
                problems.length > 0 && t("leftOut", { count: problems.length }),
                waiting.length > 0 &&
                  t("willWait", {
                    count: waiting.reduce((sum, row) => sum + row.pallets, 0),
                  }),
              )}
        </p>
      ) : null}
      <Group title={t("problems")} items={problems} keyOf={(row) => row.line}>
        {({ line, product, problem }) => (
          <ListRow
            title={words.line(t("row", { line }), product)}
            facts={errorText(problem.code, problem.values)}
          />
        )}
      </Group>
      <Group title={t("ready")} items={ready} keyOf={(row) => row.line}>
        {(row) => <ReadyRow row={row} />}
      </Group>
    </PanelPage>
  );
}

function ReadyRow({ row }: { readonly row: CheckedRow }) {
  const t = useTranslations("StockCounting.import");
  const words = useWords();
  const { errorText } = useStockTexts();
  return (
    <ListRow
      title={row.product}
      facts={words.line(
        t("row", { line: row.line }),
        t("amount", {
          pallets: words.pallets(row.pallets),
          pieces: words.pieces(row.pieces, row.productId),
        }),
        row.lot && t("lot", { lot: row.lot }),
        row.expiresOn && t("until", { day: words.day(row.expiresOn) }),
      )}
      value={row.place ?? t("waits")}
    >
      {row.waits ? (
        <span className="block text-xs text-warning">
          {errorText(row.waits.code, row.waits.values)}
        </span>
      ) : null}
    </ListRow>
  );
}

/** While it is added, when it was stopped, and when it is done. */
function Progress({
  run,
  left,
  onLeaveOut,
}: {
  readonly run: ImportRun;
  /** Rows of the table that were not added. */
  readonly left: number;
  /** The row goes back into the table. */
  readonly onLeaveOut: (line: number) => void;
}) {
  const t = useTranslations("StockCounting.import");
  const { open } = useDesk();
  const { job, state, failure } = run;
  const { done, total, waiting, finished } = progressOf(job!);
  const line = failure?.line;
  const busy = state !== "idle";
  const text = t(finished ? "allAdded" : "progress", { done, total });
  return (
    <PanelPage
      title={t("title")}
      parent={SETTINGS}
      foot={
        finished ? (
          <>
            <Button
              type="button"
              variant="outline"
              className="min-w-fit"
              onClick={run.clear}
            >
              {t(left ? "toRest" : "another")}
            </Button>
            {waiting ? (
              <MainButton
                onClick={() => {
                  run.clear();
                  open({ at: "todo", tab: "put" });
                }}
              >
                {t("toWaiting")}
              </MainButton>
            ) : null}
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
            <Button
              type="button"
              variant="outline"
              className="min-w-fit"
              onClick={run.clear}
            >
              {t("forget")}
            </Button>
            {line === undefined ? (
              <MainButton onClick={run.goOn}>{t("goOn")}</MainButton>
            ) : (
              <MainButton onClick={() => onLeaveOut(line)}>
                {t("goOnWithout", { line })}
              </MainButton>
            )}
          </>
        )
      }
    >
      <div className="space-y-1.5">
        <p role="status" className="text-sm font-medium">
          {text}
        </p>
        <Meter value={done} most={total} label={text} />
        <p className="text-xs text-muted">
          {finished
            ? waiting
              ? t("nowWaiting", { count: waiting })
              : t("allPlaced")
            : t(busy ? "stayHere" : "isStopped")}
        </p>
      </div>
      {finished && left ? (
        <Notice tone="warning" title={t("stillThere", { count: left })} />
      ) : null}
      {failure ? (
        <Notice
          tone="danger"
          role="alert"
          title={
            line === undefined
              ? failure.message
              : t("refused", { line, why: failure.message })
          }
        />
      ) : null}
    </PanelPage>
  );
}
