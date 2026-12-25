"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormField } from "@/components/ui/FormField";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { SelectControl } from "@/components/ui/SelectControl";
import { StatStrip } from "@/components/ui/StatStrip";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { downloadCsv, toCsv } from "@/lib/csv";
import { countRefs, type CountPage } from "@/lib/convex/stockApi";
import { COUNT_PART } from "../../../../convex/model/stock/counting";
import { COUNT_REASONS } from "../../../../convex/model/stock/reasons";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { TaskFailure } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { COUNTS, Meter, WithCount } from "./CountParts";
import { inParts } from "../parts/inParts";
import { MainButton } from "../parts/TaskParts";
import { CountSheet } from "./CountSheet";
import { Difference } from "./Difference";
import { lineDiffers, sheetOf } from "./exported";
import { useCountWords } from "./useCountWords";
import { isRecord, isText, useKept } from "./useKept";
import { useShowOnce } from "../parts/useShowOnce";
import { inWalkingOrder } from "../parts/walk";

type Line = CountPage["lines"][number];
const NAMED = 12;

/** How far a count is, what differs, and the decision about it. */
export function CountReviewPage({ id }: { readonly id?: string | undefined }) {
  const { warehouseId } = useDesk();
  const outcome = useQuery(
    countRefs.get,
    id === undefined ? "skip" : { warehouseId, countId: id },
  );
  return (
    <WithCount id={id} outcome={outcome}>
      {(count) => <OneCount count={count} />}
    </WithCount>
  );
}

/**
 * The commands and what came of them live here: the count can be in its next
 * state, and its page another one, before the answer is.
 */
function OneCount({ count }: { readonly count: CountPage }) {
  const cancel = useStockTask(countRefs.cancel);
  const again = useStockTask(countRefs.again);
  const approve = useStockTask(countRefs.approve);
  const [result, setResult] = useKept(`${count.id}/result`, null, isResult);
  switch (count.status) {
    case "OPEN":
      return <Running count={count} cancel={cancel} />;
    case "REVIEW":
      return (
        <Review
          count={count}
          again={again}
          approve={approve}
          result={result}
          onResult={setResult}
        />
      );
    default:
      return <Over count={count} result={result} />;
  }
}
type Task<
  Reference extends (typeof countRefs)["cancel" | "again" | "approve"],
> = ReturnType<typeof useStockTask<Reference>>;

/** Who and when, under the name of a count. */
function useFacts() {
  const t = useTranslations("StockCounting.review");
  const words = useWords();
  return ({ number, by, startedAt, endedAt, approvedBy, status }: CountPage) =>
    words.line(
      number,
      status === "OPEN" || status === "CANCELLED"
        ? t("startedBy", { name: by.name, when: words.moment(startedAt) })
        : t("countedBy", {
            name: by.name,
            when: words.moment(endedAt ?? startedAt),
          }),
      approvedBy && t("approvedBy", { name: approvedBy.name }),
    );
}

/** The whole count as a file for Excel. */
function DownloadButton({ count }: { readonly count: CountPage }) {
  const t = useTranslations("StockCounting.review");
  const { reasonText } = useStockTexts();
  const words = useWords();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() => {
        const { headers, rows } = sheetOf(count, {
          title: (column) => t(`file.${column}`),
          reason: reasonText,
          moment: words.moment,
        });
        downloadCsv(`${count.number}.csv`, toCsv(headers, rows));
      }}
    >
      {t("download")}
    </Button>
  );
}

function Running({
  count,
  cancel,
}: {
  readonly count: CountPage;
  readonly cancel: Task<typeof countRefs.cancel>;
}) {
  const t = useTranslations("StockCounting.review");
  const { name, progress } = useCountWords();
  const factsOf = useFacts();
  const { board, open, warehouseId } = useDesk();
  const mayCount = useCan("stock", "countStock");
  const [sheet, setSheet] = useState(false);
  const [asking, setAsking] = useState(false);
  const { id, lines, blind, counted, places, number } = count;
  const left = useMemo(
    () => lines.filter((line) => line.status !== "COUNTED").map((l) => l.place),
    [lines],
  );
  const legend = t("legendLeft");
  useMapLayer(
    useMemo(() => {
      const codes = new Set(left);
      return {
        filter: { places: codes },
        ...(blind ? { hidden: codes } : {}),
        legend,
      };
    }, [left, blind, legend]),
  );
  useShowOnce(left, id);
  const again = lines.filter(({ status }) => status === "AGAIN").length;
  return (
    <PanelPage
      title={name(count.scope)}
      facts={factsOf(count)}
      parent={COUNTS}
      foot={
        mayCount ? (
          <>
            <Button
              type="button"
              variant="outline"
              className="min-w-fit"
              onClick={() => {
                cancel.clear();
                setAsking(true);
              }}
            >
              {t("cancel")}
            </Button>
            <MainButton onClick={() => open({ at: "count", id })}>
              {t(counted ? "goOn" : "begin")}
            </MainButton>
          </>
        ) : null
      }
    >
      <section className="space-y-1.5">
        <p className="text-sm font-medium">{progress(count)}</p>
        <Meter value={counted} most={places} label={progress(count)} />
        {count.still ? (
          <p className="text-xs text-muted">{t("still")}</p>
        ) : null}
        {again ? (
          <p className="text-xs text-muted">{t("again", { count: again })}</p>
        ) : null}
      </section>
      <section aria-label={t("left")} className="space-y-1.5">
        <SectionHeader level={3} title={t("left")} meta={left.length} />
        <p className="text-sm wrap-anywhere">
          {left.length > NAMED
            ? t("andMore", {
                spots: left.slice(0, NAMED).join(", "),
                count: left.length - NAMED,
              })
            : left.join(", ")}
        </p>
        <div className="-mx-3 flex flex-wrap [--button-height:2.25rem] dense:-mx-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSheet(true)}
          >
            {t("print")}
          </Button>
          <DownloadButton count={count} />
        </div>
      </section>
      {sheet ? (
        <CountSheet
          codes={inWalkingOrder(board.layout, left)}
          blind={blind}
          name={`${number} ${name(count.scope)}`}
          onDone={() => setSheet(false)}
        />
      ) : null}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t("cancelAsk", { number })}
        description={t(counted ? "cancelLoses" : "cancelNothing")}
        error={cancel.failure?.message}
        cancelLabel={t("keep")}
        confirmLabel={t("cancelYes")}
        pendingLabel={t("cancelYes")}
        pending={cancel.busy}
        tone="destructive"
        onConfirm={() =>
          cancel.act(
            { warehouseId, countId: id },
            t("cancelled", { number }),
            () => setAsking(false),
          )
        }
      />
    </PanelPage>
  );
}

type Reasons = Readonly<Record<string, string>>;
const NO_REASONS: Reasons = {};
const isReasons = (value: unknown): value is Reasons =>
  isRecord(value) && Object.values(value).every(isText);

function Review({
  count,
  again,
  approve,
  result,
  onResult,
}: {
  readonly count: CountPage;
  readonly again: Task<typeof countRefs.again>;
  readonly approve: Task<typeof countRefs.approve>;
  readonly result: Result | null;
  readonly onResult: (result: Result) => void;
}) {
  const t = useTranslations("StockCounting.review");
  const words = useWords();
  const { name } = useCountWords();
  const { errorText, reasonText } = useStockTexts();
  const factsOf = useFacts();
  const { warehouseId, open, tell } = useDesk();
  const mayApprove = useCan("stock", "approveStock");
  const mayCount = useCan("stock", "countStock");
  const { id, number, lines, approval } = count;
  const [reasons, setReasons, forget] = useKept(
    `${id}/reasons`,
    NO_REASONS,
    isReasons,
  );
  const [tried, setTried] = useState(false);
  const [progress, setProgress] = useState<{
    readonly done: number;
    readonly spots: number;
  } | null>(null);

  // The spots that are as listed were closed when the count was finished.
  const pending = useMemo(() => lines.filter(({ done }) => !done), [lines]);
  const shown = pending.filter(lineDiffers);
  const hiddenOnes = pending.length - shown.length;
  const reasonOf = (line: Line) => reasons[line.locationId] ?? line.reason;
  const without = pending.filter((line) => !reasonOf(line));
  const codes = useMemo(() => pending.map(({ place }) => place), [pending]);
  const legend = t("legendDiffer");
  useMapLayer(
    useMemo(
      () => ({ filter: { places: new Set(codes) }, legend }),
      [codes, legend],
    ),
  );
  useShowOnce(codes, id);
  const may = mayApprove && approval.allowed;
  const busy =
    approve.busy ||
    again.busy ||
    // Between two parts. One that was refused gives the page back.
    (progress !== null && !approve.failure);
  const missingPieces = shown
    .flatMap((line) => line.missing)
    .reduce((sum, pallet) => sum + pallet.pieces, 0);

  const setAll = (reason: string) =>
    setReasons({
      ...reasons,
      ...Object.fromEntries(pending.map((line) => [line.locationId, reason])),
    });
  function submit() {
    if (!may || busy) return;
    setTried(true);
    if (without.length) return;
    again.clear();
    const content = {
      warehouseId,
      countId: id,
      reasons: pending.map((line) => ({
        locationId: line.locationId,
        reason: reasonOf(line)!,
      })),
    };
    const total = pending.length;
    const said = t("approved", { number, spots: total });
    let parts = 0;
    const next = (sum: Result) =>
      approve.act(content, said, ({ left = 0, skipped = 0, waiting = 0 }) => {
        const all = {
          skipped: sum.skipped + skipped,
          waiting: sum.waiting + waiting,
        };
        onResult(all);
        parts += 1;
        const part = { done: total - left, spots: total };
        // Undo would only take back the last part.
        if (left > 0 || parts > 1)
          tell({ text: left ? t("part", part) : said });
        if (left > 0) {
          setProgress(part);
          next(all);
        } else {
          forget();
          setProgress(null);
        }
      });
    next(result ?? { skipped: 0, waiting: 0 });
  }
  const recount = (some: readonly Line[]) => {
    const parts = inParts(
      some.map((line) => line.locationId),
      COUNT_PART,
    );
    const said = t("sentBack", { count: some.length });
    const next = (i: number) => {
      const content = { warehouseId, countId: id, locationIds: parts[i]! };
      if (i < parts.length - 1) again.act(content, said, () => next(i + 1));
      else
        again.send(content, said, () => {
          // Whoever only approves stays, and sees how far the count is.
          if (mayCount) open({ at: "count", id, tab: some[0]!.locationId });
        });
    };
    next(0);
  };
  const options = COUNT_REASONS.map((value) => ({
    value,
    label: reasonText(value),
  }));
  return (
    <PanelPage
      title={name(count.scope)}
      facts={factsOf(count)}
      parent={COUNTS}
      onSubmit={submit}
      foot={
        may ? (
          <>
            <Button
              type="button"
              variant="outline"
              className="min-w-fit"
              disabled={busy}
              onClick={() => recount(pending)}
            >
              {t("countAgain", { count: pending.length })}
            </Button>
            <MainButton busy={busy}>{t("approve")}</MainButton>
          </>
        ) : null
      }
    >
      <div className="space-y-4">
        <StatStrip
          label={t("result")}
          items={[
            {
              id: "same",
              label: t("same"),
              value: words.number(count.places - pending.length),
            },
            {
              id: "differ",
              label: t("differences"),
              value: words.number(pending.length),
            },
            ...(missingPieces
              ? [
                  {
                    id: "pieces",
                    label: t("missingPieces"),
                    value: words.number(missingPieces),
                  },
                ]
              : []),
          ]}
        />
        {!mayApprove ? (
          <Notice tone="accent" title={t("waits")} />
        ) : !approval.allowed ? (
          <Notice tone="warning" title={errorText("OWN_COUNT")} />
        ) : approval.own ? (
          <Notice tone="accent" title={t("own")} />
        ) : null}
        {may && (pending.length > 2 || hiddenOnes > 0) ? (
          <FormField id={`${id}-all`} label={t("sameReason")}>
            {(control) => (
              <SelectControl
                id={control.id}
                size="compact"
                value={sameOf(pending.map(reasonOf))}
                options={options}
                onValueChange={setAll}
                placeholder={t("choose")}
                emptyLabel={t("choose")}
                disabled={busy}
              />
            )}
          </FormField>
        ) : null}
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {shown.map((line) => (
            <Difference
              key={line.locationId}
              line={line}
              {...(may
                ? {
                    decide: {
                      reason: reasonOf(line) ?? "",
                      options,
                      disabled: busy,
                      error:
                        tried && !reasonOf(line) ? t("chooseOne") : undefined,
                      onReason: (reason: string) =>
                        setReasons({ ...reasons, [line.locationId]: reason }),
                      onAgain:
                        pending.length > 1 ? () => recount([line]) : undefined,
                    },
                  }
                : {})}
            />
          ))}
        </ul>
        {hiddenOnes ? (
          <p className="text-xs text-muted">
            {t("notShown", { count: hiddenOnes })}
          </p>
        ) : null}
        <div className="-mx-3 flex [--button-height:2.25rem] dense:-mx-2">
          <DownloadButton count={count} />
        </div>
        {progress !== null && !approve.failure ? (
          <p role="status" className="text-sm text-muted">
            {t("part", progress)}
          </p>
        ) : null}
        {tried && without.length > 0 ? (
          <ErrorNotice
            message={errorText("REASONS_NEEDED", { left: without.length })}
          />
        ) : null}
        <TaskFailure task={again.failure ? again : approve} />
      </div>
    </PanelPage>
  );
}
/** The reason, when all of them have the same one. */
const sameOf = (reasons: readonly (string | undefined)[]) =>
  new Set(reasons).size === 1 ? (reasons[0] ?? "") : "";

/** What an approval could not put right, over all its parts. */
interface Result {
  readonly skipped: number;
  readonly waiting: number;
}
const isResult = (value: unknown): value is Result | null =>
  value === null ||
  (isRecord(value) &&
    typeof value.skipped === "number" &&
    typeof value.waiting === "number");

/** A count that is finished or cancelled. Nothing can be changed here. */
function Over({
  count,
  result,
}: {
  readonly count: CountPage;
  readonly result: Result | null;
}) {
  const t = useTranslations("StockCounting.review");
  const words = useWords();
  const { name, result: resultText } = useCountWords();
  const factsOf = useFacts();
  const { open } = useDesk();
  const { id, lines, by, approvedBy, status, places } = count;
  const differing = lines.filter(lineDiffers);
  const codes = useMemo(() => lines.map(({ place }) => place), [lines]);
  const legend = t("legendCounted");
  useMapLayer(
    useMemo(
      () => ({ filter: { places: new Set(codes) }, legend }),
      [codes, legend],
    ),
  );
  useShowOnce(codes, id);
  const cancelled = status === "CANCELLED";
  return (
    <PanelPage title={name(count.scope)} facts={factsOf(count)} parent={COUNTS}>
      {result?.waiting ? (
        <Notice
          tone="warning"
          title={t("foundWait", { count: result.waiting })}
          action={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => open({ at: "todo", tab: "put" })}
            >
              {t("toWaiting")}
            </Button>
          }
        />
      ) : null}
      {result?.skipped ? (
        <Notice tone="accent" title={t("skipped", { count: result.skipped })} />
      ) : null}
      <p className="text-sm">
        {cancelled
          ? t("wasCancelled")
          : words.line(
              words.spots(places),
              resultText(count.missing ?? 0, count.found ?? 0),
            )}
      </p>
      {approvedBy && approvedBy.id === by.id ? (
        <p className="text-sm text-muted">{t("samePerson")}</p>
      ) : null}
      {differing.length ? (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {differing.map((line) => (
            <Difference key={line.locationId} line={line} closed />
          ))}
        </ul>
      ) : null}
      {count.more ? (
        <p className="text-xs text-muted">{t("moreInFile")}</p>
      ) : null}
      {cancelled ? null : (
        <div className="-mx-3 flex [--button-height:2.25rem] dense:-mx-2">
          <DownloadButton count={count} />
        </div>
      )}
    </PanelPage>
  );
}
