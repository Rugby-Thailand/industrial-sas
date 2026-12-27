"use client";

import { Printer } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCan } from "@/hooks/useCan";
import { useKeptResult } from "@/hooks/useKeptResult";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import { useQuery } from "@/lib/convex/react";
import { layoutPlanRefs, type LayoutPlan } from "@/lib/convex/stockApi";
import { NumberBox } from "@/features/storageKit";
import { labelIn } from "../../../../convex/model/storageMap/rows";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { PrintSheet } from "@/components/system/PrintSheet";
import { TaskFailure, TaskFoot } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import {
  changedSizes,
  isSize,
  SIZE,
  sizeNow,
  type SizeEdits,
  type SizeValue,
} from "./measures";
import { PlanBlocks } from "./PlanBlocks";
import { useApplyLayout } from "./useApplyLayout";

/** Its texts are on the page; the stock's list has no words for them. */
const REFUSALS = [
  "SIZE_INVALID",
  "NOT_IN_APP",
  "CANNOT_DRAW",
  "SIZE_UNKNOWN",
  "STOCK_DOES_NOT_FIT",
  "NOT_FOUND",
] as const;

export function MeasuresPage({ id }: { readonly id: string | undefined }) {
  const t = useTranslations("StockOffice.measures");
  const { warehouseId, building } = useDesk();
  const mayChange = useCan("buildingLayouts", "update");
  const outcome = useQuery(
    layoutPlanRefs.list,
    mayChange ? { warehouseId } : "skip",
  );
  const plans = outcome?.ok ? outcome.value : undefined;
  const plan = plans?.find(({ key, buildingId }) =>
    id === undefined ? buildingId === building.id : key === id,
  );
  if (plan?.measures.length) return <Measures key={plan.key} plan={plan} />;
  return (
    <PanelPage title={t("title")} parent={{ at: "settings" }}>
      {!mayChange ? (
        <EmptyState compact title={t("notAllowed")} />
      ) : plans ? (
        <EmptyState compact title={t("nothing")} />
      ) : (
        <DataGate outcome={outcome}>{() => null}</DataGate>
      )}
    </PanelPage>
  );
}

function Measures({ plan }: { readonly plan: LayoutPlan }) {
  const t = useTranslations("StockOffice.measures");
  const locale = useLocale();
  const format = useFormatter();
  const { warehouseId, building, open, tell } = useDesk();
  const { key, measures } = plan;
  const [edits, setEdits] = useState<SizeEdits>({});
  const [printing, setPrinting] = useState(false);
  /** Somebody pressed Save while a box was empty. */
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const { values, unclear } = useMemo(
    () => changedSizes(measures, edits),
    [measures, edits],
  );
  /** A size typed back to what it was is no work to lose. */
  const dirty = values.length > 0 || unclear;
  const task = useStockTask(layoutPlanRefs.setMeasures, {
    dirty,
    reset: () => setEdits({}),
  });
  const apply = useApplyLayout();
  const trial = useTrial(plan, values);
  const left = measures.filter(({ measured }) => measured === undefined).length;
  const set = (measureId: string, value: SizeEdits[string] | undefined) => {
    const { [measureId]: _, ...others } = edits;
    setEdits(value === undefined ? others : { ...others, [measureId]: value });
  };
  const busy = task.busy || apply.busy;
  const stops = trial.stops;
  const redraw = () =>
    apply.start({ key }, () => {
      tell({ text: t("saved") });
    });
  const save = () => {
    if (busy) return;
    if (unclear) {
      setTried(true);
      const first = measures.findIndex(({ id }) => {
        const edit = edits[id];
        return edit && !edit.plan && !isSize(edit.value);
      });
      form.current?.querySelectorAll("input")[first]?.focus();
      return;
    }
    if (!values.length || stops) return;
    // A newer layout may wait as well. Only who looked at it puts it to use.
    const follows = plan.upToDate && !trial.hasProblems;
    task.act(
      { warehouseId, key, values },
      t(follows ? "savedDrawing" : "savedOnly"),
      () => {
        setEdits({});
        if (follows) redraw();
      },
    );
  };
  const refusal = task.failure
    ? REFUSALS.find((code) => code === task.failure?.code)
    : undefined;
  const failure = task.failure && {
    code: task.failure.code,
    message: refusal ? t(`errors.${refusal}`) : task.failure.message,
  };
  return (
    <PanelPage
      title={t("title")}
      facts={labelIn(plan.name, locale)}
      parent={{ at: "settings" }}
      onSubmit={save}
      side={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setPrinting(true)}
        >
          <Printer aria-hidden="true" />
          {t("print")}
        </Button>
      }
      foot={
        dirty ? (
          <TaskFoot
            task={{ ...task, busy }}
            label={t("save", { count: values.length })}
            disabled={(!values.length && !unclear) || stops || trial.asking}
          />
        ) : undefined
      }
    >
      <p role="status" className="text-sm font-medium">
        {left ? t("left", { left, count: measures.length }) : t("allDone")}
      </p>
      <p className="text-sm text-muted">{t("how")}</p>
      {!plan.upToDate && !dirty && !apply.busy ? (
        <Notice
          title={t("waits")}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => open({ at: "layouts" })}
            >
              {t("toLayouts")}
            </Button>
          }
        />
      ) : null}
      <TrialResult trial={trial} />
      <div ref={form} className="space-y-4">
        {measures.map((measure) => {
          const label = labelIn(measure.label, locale);
          const edit = edits[measure.id];
          const own = edit ? !edit.plan : measure.measured !== undefined;
          return (
            <div key={measure.id} className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <NumberBox
                  label={
                    measure.no === undefined
                      ? label
                      : t("numbered", { no: measure.no, label })
                  }
                  unit={t("metres")}
                  whole={false}
                  min={SIZE.min}
                  max={SIZE.max}
                  value={sizeNow(measure, edit)}
                  disabled={busy}
                  onChange={(value) => set(measure.id, { value, plan: false })}
                  hint={
                    own
                      ? t("planSaid", { size: format.number(measure.value) })
                      : t("from", { source: labelIn(measure.from, locale) })
                  }
                  error={
                    task.failure?.field === measure.id ||
                    (tried && edit?.value === null)
                      ? t("errors.SIZE_INVALID")
                      : undefined
                  }
                />
              </div>
              {/* As low as the label above the box, so it stands beside it. */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-5 min-h-9 w-24 shrink-0 dense:mt-6"
                aria-label={t(own ? "planLabel" : "rightLabel", { label })}
                disabled={busy}
                onClick={() =>
                  set(
                    measure.id,
                    !own
                      ? { value: measure.value, plan: false }
                      : measure.measured === undefined
                        ? undefined
                        : { value: measure.value, plan: true },
                  )
                }
              >
                {t(own ? "plan" : "right")}
              </Button>
            </div>
          );
        })}
      </div>
      {apply.message ? (
        <Notice
          tone="warning"
          role="alert"
          title={t("notDrawn")}
          body={apply.message}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => open({ at: "layouts" })}
            >
              {t("toLayouts")}
            </Button>
          }
        />
      ) : null}
      <TaskFailure task={{ busy, failure }} />
      {printing ? (
        <PrintSheet onDone={() => setPrinting(false)}>
          <MeasureSheet plan={plan} place={building.name} />
        </PrintSheet>
      ) : null}
    </PanelPage>
  );
}

/** Asks what the typed sizes would do, and draws them on the open map. */
function useTrial(plan: LayoutPlan, values: readonly SizeValue[]) {
  const { warehouseId, building } = useDesk();
  const wanted = JSON.stringify(values);
  const settled = useDebouncedSearch(wanted);
  const asked = settled !== "[]" && wanted !== "[]";
  const outcome = useQuery(
    layoutPlanRefs.tryMeasures,
    asked
      ? {
          warehouseId,
          key: plan.key,
          values: JSON.parse(settled) as SizeValue[],
        }
      : "skip",
  );
  const { data } = useKeptResult(
    outcome?.ok ? outcome.value : undefined,
    plan.key,
    wanted,
  );
  const answer = wanted === "[]" ? undefined : data;
  const drawn = answer?.drawn ? answer : undefined;
  // Another building's sizes do not belong on the map that is open.
  const layout = plan.buildingId === building.id ? drawn?.layout : undefined;
  useMapLayer(useMemo(() => (layout ? { layout } : null), [layout]));
  return {
    drawn,
    failed: answer && !answer.drawn ? answer.code : undefined,
    stops: answer !== undefined && !(answer.drawn && answer.canSave),
    hasProblems: (drawn?.problemCount ?? 0) > 0,
    /** The answer to the last number is not here yet. */
    asking: wanted !== "[]" && (wanted !== settled || outcome === undefined),
  };
}

function TrialResult({
  trial: { drawn, failed },
}: {
  readonly trial: ReturnType<typeof useTrial>;
}) {
  const t = useTranslations("StockOffice.measures");
  const words = useWords();
  if (failed)
    return <Notice tone="danger" role="alert" title={t(`errors.${failed}`)} />;
  if (!drawn) return null;
  const problems = drawn.problems.map((problem) => ({
    kind: "LAYOUT_PROBLEM" as const,
    problem,
  }));
  return (
    <>
      <p role="status" className="text-sm text-muted">
        {drawn.changed || drawn.added || drawn.removed
          ? words.line(
              drawn.changed > 0 && t("moves", { count: drawn.changed }),
              drawn.added > 0 && t("adds", { count: drawn.added }),
              drawn.removed > 0 && t("removes", { count: drawn.removed }),
            )
          : t("noMoves")}
      </p>
      <PlanBlocks
        title={t("stockInTheWay")}
        blocks={drawn.blocks}
        count={drawn.blockCount}
      />
      <PlanBlocks
        title={t("problems")}
        blocks={problems}
        count={drawn.problemCount}
      />
    </>
  );
}

/**
 * The list to walk around with; the last column is for the pencil. The
 * numbers are those on the drawing, so a size without one has none here.
 */
function MeasureSheet({
  plan: { measures, name },
  place,
}: {
  readonly plan: LayoutPlan;
  readonly place: string;
}) {
  const t = useTranslations("StockOffice.measures.sheet");
  const locale = useLocale();
  const format = useFormatter();
  const words = useWords();
  const { today } = useDesk();
  return (
    <>
      <h1 className="text-lg font-semibold">{t("title")}</h1>
      <p className="mb-3">
        {words.line(
          labelIn(name, locale) || place,
          format.dateTime(new Date(`${today}T00:00:00Z`), {
            timeZone: "UTC",
            dateStyle: "long",
          }),
        )}
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-12">{t("no")}</TableHead>
            <TableHead>{t("what")}</TableHead>
            <TableHead numeric>{t("now")}</TableHead>
            <TableHead>{t("from")}</TableHead>
            <TableHead>{t("measured")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {measures.map((measure) => (
            <TableRow key={measure.id}>
              <TableCell>{measure.no ?? "–"}</TableCell>
              <TableCell wrap>{labelIn(measure.label, locale)}</TableCell>
              <TableCell numeric>
                {format.number(measure.measured ?? measure.value)}
              </TableCell>
              <TableCell wrap>
                {measure.measured === undefined
                  ? labelIn(measure.from, locale)
                  : t("onSite")}
              </TableCell>
              <TableCell>
                <span className="inline-block w-24 border-b border-border-strong">
                  &nbsp;
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
