"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { Segmented } from "@/components/ui/Segmented";
import { placeSettingsRefs } from "@/lib/convex/stockApi";
import {
  conditionAt,
  type PlaceState,
} from "../../../../convex/model/stock/board";
import {
  fitLoad,
  fitOf,
  hasBoards,
  positionsOf,
  roomFor,
} from "../../../../convex/model/stock/fit";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import type { MapLayer } from "../desk/mapLayers";
import { PanelPage } from "../desk/PanelPage";
import { NumberBox } from "../parts/NumberBox";
import { TaskFailure, TaskFoot } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import {
  ClosedReason,
  ConditionField,
  sizeIsRight,
  SizeFields,
} from "./limitParts";
import {
  allSeats,
  changesOf,
  clashError,
  effectOf,
  formOf,
  planForm,
  withLimits,
  type SpotForm,
} from "./limits";
import { LimitsManyPage } from "./LimitsManyPage";
import { useGo } from "../parts/useGo";
import { useRights } from "../parts/useRights";

const UNTOUCHED: Partial<SpotForm> = {};

/** The settings of one spot, or of the chosen ones. */
export function LimitsPage({ id }: { readonly id?: string | undefined }) {
  const t = useTranslations("StockWork.limits");
  const { board } = useDesk();
  const { places } = useRights();
  const state = id === undefined ? undefined : board.stock.byId.get(id);
  if (!places || (id !== undefined && !state))
    return (
      <PanelPage title={t("title")}>
        <EmptyState title={places ? t("gone") : t("notAllowed")} />
      </PanelPage>
    );
  return state ? <OneSpot state={state} /> : <LimitsManyPage />;
}

function OneSpot({ state }: { readonly state: PlaceState }) {
  const t = useTranslations("StockWork.limits");
  const { warehouseId, building, back } = useDesk();
  const { errorText, eventText } = useStockTexts();
  const words = useWords();
  const go = useGo();
  const { place, settings } = state;
  /** Only what was touched: the rest follows what others set meanwhile. */
  const [typed, setTyped] = useState<Partial<SpotForm>>(UNTOUCHED);
  const [tried, setTried] = useState(false);
  /** The box is empty or unclear; null in the form means "as planned". */
  const [noStack, setNoStack] = useState(false);
  const form = useMemo(
    (): SpotForm => ({ ...formOf(state), ...typed }),
    [typed, state],
  );
  const change = (part: Partial<SpotForm>) => setTyped({ ...typed, ...part });
  const set = useMemo(() => changesOf(state, form), [state, form]);
  const changed = Object.keys(set).length > 0;
  const task = useStockTask(placeSettingsRefs.save, {
    dirty: changed || noStack,
    reset: () => {
      setTyped(UNTOUCHED);
      setNoStack(false);
    },
  });

  const next = useMemo(() => withLimits(settings, set), [settings, set]);
  const fit = fitOf(place, next);
  const { clashes } = effectOf([state], set);
  const [clash] = clashes;
  const problem = clash && clashError(clash);
  const boards = hasBoards(place);
  const planHigh = fitLoad(place, place.load).up;
  const stored = state.seats.filter((seat) => seat.state === "stored").length;
  const noReason = !form.open && form.reason.trim() === "";
  const plan = planForm(place);
  const isPlan = (["w", "d", "h", "high"] as const).every(
    (key) => form[key] === plan[key],
  );
  useMapLayer(
    useMemo((): MapLayer => {
      const { code } = place;
      const sized = sizeIsRight(form);
      return {
        selected: [code],
        ...(changed && sized
          ? {
              draft: new Map([[code, next]]),
              ghosts: {
                code,
                settings: next,
                seats: allSeats(fitOf(place, next), form.h!),
              },
              legend: t("ghosts"),
            }
          : {}),
      };
    }, [place, changed, form, next, t]),
  );

  const save = () => {
    setTried(true);
    if (!sizeIsRight(form) || noStack || noReason || clash) return;
    if (!changed) return back();
    task.send(
      {
        warehouseId,
        buildingId: building.id,
        locationIds: [place.id],
        set,
      },
      eventText({
        key: "pallets.limits",
        values: { places: 1, place: place.code },
      }),
    );
  };
  const room = roomFor(fit);
  const effect = {
    count: room,
    floor: positionsOf(fit),
    high: fit.up,
  };
  return (
    <PanelPage
      title={t("titleOne", { spot: place.code })}
      parent={{ at: "spot", id: place.id }}
      onSubmit={save}
      foot={<TaskFoot task={task} label={t("save")} />}
    >
      {place.rack ? null : (
        <NumberBox
          label={boards ? t("boards") : t("stack")}
          steps
          min={1}
          max={Math.max(1, fit.max)}
          value={
            noStack
              ? null
              : (form.high ?? Math.min(planHigh, Math.max(1, fit.max)))
          }
          onChange={(high) => {
            setNoStack(high === null);
            if (high !== null)
              change({ high: high === planHigh ? null : high });
          }}
          error={tried && noStack ? t("enterStack") : task.errorOf("stackHigh")}
        />
      )}
      <SizeFields
        size={form}
        onChange={(size) => change(size)}
        tried={tried}
        errorOf={task.errorOf}
      />
      {sizeIsRight(form) ? (
        <p className="text-sm text-muted">
          {room === 0
            ? t("fitsNothing")
            : place.rack
              ? t("roomLevel", effect)
              : boards
                ? t("roomBoards", effect)
                : t("room", effect)}
        </p>
      ) : null}
      {problem ? (
        <Notice
          tone="danger"
          role="alert"
          title={errorText(problem.code, problem.values)}
        />
      ) : null}
      {isPlan && !noStack ? null : (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="px-0 dense:px-0"
          onClick={() => {
            setNoStack(false);
            change(plan);
          }}
        >
          {t("asPlanned")}
        </Button>
      )}
      <div className="space-y-2">
        <p aria-hidden="true" className="text-xs font-medium">
          {t("use")}
        </p>
        <Segmented
          fill
          label={t("use")}
          value={form.open ? "open" : "closed"}
          options={[
            { value: "open", label: t("open") },
            { value: "closed", label: t("closed") },
          ]}
          onValueChange={(value) => change({ open: value === "open" })}
        />
        {form.open ? null : (
          <>
            <ClosedReason
              value={form.reason}
              onChange={(reason) => change({ reason })}
              error={
                tried && noReason
                  ? t("enterReason")
                  : task.errorOf("closedReason")
              }
            />
            <p className="text-xs text-muted">
              {stored ? t("closedLeave", { count: stored }) : t("closedHint")}
            </p>
          </>
        )}
      </div>
      <ConditionField
        value={form.condition}
        onChange={(condition) => change({ condition })}
        first={t("planCondition", { name: words.condition(place.condition) })}
        error={task.errorOf("condition")}
      />
      <Mismatch
        state={state}
        condition={conditionAt({ place, settings: next })}
      />
      <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
        <div>
          <p className="text-sm font-medium">{t("label")}</p>
          <p className="text-xs text-muted">{t("labelHint")}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            go.withSpots({ at: "labels", tab: "spots" }, [place.id])
          }
        >
          {t("printLabel")}
        </Button>
      </div>
      <TaskFailure task={task} />
    </PanelPage>
  );
}

/** Pallets that are here already, but ask for other conditions. */
function Mismatch({
  state,
  condition,
}: {
  readonly state: PlaceState;
  readonly condition: string;
}) {
  const t = useTranslations("StockWork.limits");
  const { board } = useDesk();
  const wrong = condition
    ? state.seats.filter(({ pallet }) => {
        const needs = board.products.get(pallet.productId)?.condition;
        return needs && needs !== condition;
      }).length
    : 0;
  return wrong ? (
    <Notice tone="warning" title={t("mismatch", { count: wrong })} />
  ) : null;
}
