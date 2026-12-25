"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { Segmented } from "@/components/ui/Segmented";
import { SelectControl } from "@/components/ui/SelectControl";
import { placeSettingsRefs } from "@/lib/convex/stockApi";
import { fitOf, hasBoards } from "../../../../convex/model/stock/fit";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { TaskFailure, TaskFoot } from "../parts/TaskFoot";
import { MOST_AT_ONCE } from "../parts/inParts";
import { useStockTask } from "../parts/useStockTask";
import {
  ClosedReason,
  ConditionField,
  sizeIsRight,
  SizeFields,
  type Size,
} from "./limitParts";
import { clashError, effectOf, withLimits, type LimitsSet } from "./limits";
import { useSay } from "./useSay";

type Use = "keep" | "open" | "closed";
interface Form {
  /** "" leaves it, "plan" is the plan's again. */
  readonly high: string;
  readonly sized: boolean;
  readonly size: Size;
  readonly use: Use;
  readonly reason: string;
  readonly condition: string;
}
const EMPTY: Form = {
  high: "",
  sized: false,
  size: { w: null, d: null, h: null },
  use: "keep",
  reason: "",
  condition: "",
};
const PLAN = "plan";

/** Changes only what somebody sets here; the rest of each spot stays. */
export function LimitsManyPage() {
  const t = useTranslations("StockWork.limits");
  const { board, chosen, warehouseId, building, open, back } = useDesk();
  const { errorText, eventText } = useStockTexts();
  const say = useSay();
  const [form, setForm] = useState(EMPTY);
  const [tried, setTried] = useState(false);
  /** One change takes 50 spots; these had theirs already. */
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const change = (part: Partial<Form>) => setForm({ ...form, ...part });
  const { places } = board.stock;
  const states = useMemo(
    () =>
      places.filter(({ place }) => chosen.has(place.id) && !done.has(place.id)),
    [places, chosen, done],
  );
  const set = useMemo((): LimitsSet => {
    const { high, sized, size, use, reason, condition } = form;
    return {
      ...(high ? { stackHigh: high === PLAN ? null : Number(high) } : {}),
      ...(sized
        ? {
            palletWidthMm: size.w,
            palletDepthMm: size.d,
            palletHeightMm: size.h,
          }
        : {}),
      ...(use === "keep"
        ? {}
        : { closedReason: use === "open" ? null : reason.trim() }),
      ...(condition ? { condition } : {}),
    };
  }, [form]);
  const changed = Object.keys(set).length > 0;
  const task = useStockTask(placeSettingsRefs.save, {
    dirty: changed,
    reset: () => setForm(EMPTY),
  });
  const right = !form.sized || sizeIsRight(form.size);
  const effect = useMemo(
    () => effectOf(states, right ? set : {}),
    [states, set, right],
  );
  const now = states.slice(0, MOST_AT_ONCE);
  useMapLayer(
    useMemo(
      () => ({
        selected: states.map(({ place }) => place.code),
        ...(changed && right
          ? {
              draft: new Map(
                states.map(({ place, settings }) => [
                  place.code,
                  withLimits(settings, set),
                ]),
              ),
            }
          : {}),
      }),
      [states, changed, right, set],
    ),
  );
  if (states.length === 0)
    return (
      <PanelPage title={t("title")} parent={{ at: "spots" }}>
        <EmptyState
          title={t("nothingChosen")}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => open({ at: "spots" }, { replace: true })}
            >
              {t("chooseSpots")}
            </Button>
          }
        />
      </PanelPage>
    );

  // Racks take one pallet on each level, whatever is set.
  const stacks = states.filter(({ place }) => !place.rack);
  const highest = Math.max(
    0,
    ...stacks.map(({ place, settings }) => fitOf(place, settings).max),
  );
  const heights = new Set(
    stacks.map(({ place, settings }) => fitOf(place, settings).up),
  );
  const [only] = heights;
  const noReason = form.use === "closed" && form.reason.trim() === "";
  const { clashes } = effect;
  const [clash] = clashes;
  const failed = clash && clashError(clash);
  const save = () => {
    setTried(true);
    if (!changed) return back();
    if (!right || noReason || clash) return;
    const last = now.length === states.length;
    const content = {
      warehouseId,
      buildingId: building.id,
      locationIds: now.map(({ place }) => place.id),
      set,
    };
    const said = eventText({
      key: "pallets.limits",
      values: { places: now.length, place: now[0]!.place.code },
    });
    if (last) task.send(content, said);
    else
      task.act(content, said, () =>
        setDone(new Set([...done, ...content.locationIds])),
      );
  };
  return (
    <PanelPage
      title={t("titleMany", { count: states.length })}
      parent={{ at: "spots" }}
      onSubmit={save}
      foot={
        <TaskFoot
          task={task}
          label={
            now.length < states.length
              ? t("changeFirst", { count: now.length })
              : t("change", { count: now.length })
          }
        />
      }
    >
      {now.length < states.length ? (
        <p className="text-sm text-muted">
          {t("inParts", { count: MOST_AT_ONCE })}
        </p>
      ) : null}
      {stacks.length ? (
        <div className="space-y-1">
          <p aria-hidden="true" className="text-xs font-medium">
            {stacks.every(({ place }) => hasBoards(place))
              ? t("boards")
              : t("stack")}
          </p>
          <SelectControl
            label={t("stack")}
            placeholder={t("keep")}
            emptyLabel={t("keep")}
            value={form.high}
            options={[
              {
                value: "",
                label:
                  heights.size === 1 && only !== undefined
                    ? t("keepHigh", { count: only })
                    : t("keep"),
              },
              ...Array.from({ length: highest }, (_, i) => ({
                value: String(i + 1),
                label: t("high", { count: i + 1 }),
              })),
              { value: PLAN, label: t("planHigh") },
            ]}
            onValueChange={(high) => change({ high })}
          />
          {task.errorOf("stackHigh") ? (
            <p className="text-xs text-danger">{task.errorOf("stackHigh")}</p>
          ) : null}
        </div>
      ) : null}
      <CheckboxField
        label={t("changeSize")}
        checked={form.sized}
        onChange={(event) => {
          const { load } = states[0]!.place;
          change({
            sized: event.target.checked,
            size: { w: load.w, d: load.d, h: load.h },
          });
        }}
      />
      {form.sized ? (
        <SizeFields
          size={form.size}
          onChange={(part) => change({ size: { ...form.size, ...part } })}
          tried={tried}
          errorOf={task.errorOf}
        />
      ) : null}
      {changed && right ? (
        <p role="status" className="text-sm text-muted">
          {t("effect", { count: effect.room, before: effect.before })}
        </p>
      ) : null}
      {failed ? (
        <Notice
          tone="danger"
          role="alert"
          title={
            clashes.length === 1
              ? errorText(failed.code, failed.values)
              : t("clashes", {
                  spots: say.spots(
                    clashes.map(({ state }) => state.place.code),
                  ),
                })
          }
        />
      ) : null}
      <div className="space-y-2">
        <p aria-hidden="true" className="text-xs font-medium">
          {t("use")}
        </p>
        <Segmented
          fill
          label={t("use")}
          value={form.use}
          options={[
            { value: "keep", label: t("keep") },
            { value: "open", label: t("open") },
            { value: "closed", label: t("closed") },
          ]}
          onValueChange={(use) => change({ use })}
          className="[&_label]:px-1.5"
        />
        {form.use === "closed" ? (
          <ClosedReason
            value={form.reason}
            onChange={(reason) => change({ reason })}
            error={
              tried && noReason
                ? t("enterReason")
                : task.errorOf("closedReason")
            }
          />
        ) : null}
      </div>
      <ConditionField
        value={form.condition}
        onChange={(condition) => change({ condition })}
        first={t("keep")}
        error={task.errorOf("condition")}
      />
      <TaskFailure task={task} />
    </PanelPage>
  );
}
