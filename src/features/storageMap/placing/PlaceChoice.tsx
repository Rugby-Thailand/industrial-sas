"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { Segmented } from "@/components/ui/Segmented";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import type { Board } from "../data/useBoard";
import { useDesk } from "../desk/DeskContext";
import { Choices } from "../parts/Choices";
import { NumberBox } from "../parts/NumberBox";
import { ScanField } from "../parts/ScanField";
import { useWords } from "../parts/useWords";
import { showProblem } from "./showProblem";
import {
  conditionReader,
  useChoiceLayer,
  type PlaceChoiceState,
  type PlaceOption,
} from "./usePlaceChoice";

/** What decides where pallets can go, on one line. */
export function useChoiceFacts() {
  const t = useTranslations("StockPlacing.choice");
  const words = useWords();
  const { board } = useDesk();
  return (pallets: readonly BoardPallet[]) => {
    const products = new Set(pallets.map((pallet) => pallet.productId));
    const needs = [...products].flatMap(
      (id) => board.products.get(id)?.condition || [],
    );
    const high = Math.max(0, ...pallets.map((pallet) => pallet.h ?? 0));
    const from = new Set(
      pallets.flatMap(({ id }) => {
        const placed = board.stock.pallets.get(id);
        return placed?.seat.state === "stored" ? [placed.at.place.code] : [];
      }),
    );
    const [product] = products;
    const [spot] = from;
    return words.line(
      pallets.length === 1 && pallets[0]!.code,
      products.size === 1
        ? words.product(product!)
        : t("products", { count: products.size }),
      high > 0 && t("height", { height: words.number(high / 1000) }),
      needs.length > 0 && t("needs", { code: needs[0]! }),
      spot !== undefined &&
        (from.size === 1
          ? t("nowOn", { spot })
          : t("nowOnSpots", { count: from.size })),
    );
  };
}

/** The rack levels above and below the chosen spot. */
function LevelChoice({
  chosen,
  board,
  choice,
}: {
  readonly chosen: PlaceOption;
  readonly board: Board;
  readonly choice: PlaceChoiceState;
}) {
  const t = useTranslations("StockPlacing.choice");
  const { place } = chosen.state;
  const levels = useMemo(
    () =>
      place.bay
        ? board.stock.places
            .filter(
              (other) =>
                other.place.bay === place.bay &&
                other.place.floor === place.floor,
            )
            .sort((a, b) => a.place.level - b.place.level)
        : [],
    [board.stock.places, place],
  );
  if (levels.length < 2) return null;
  return (
    <div className="space-y-1">
      <p className="text-xs leading-[1.125rem] font-medium">{t("level")}</p>
      <Segmented
        label={t("level")}
        value={place.id}
        options={levels.map((level) => ({
          value: level.place.id,
          label: String(level.place.level),
          disabled: !choice.freeAt(level.place.id),
        }))}
        onValueChange={(id) => {
          const level = levels.find((one) => one.place.id === id);
          if (level) choice.choose(level);
        }}
      />
    </div>
  );
}

/**
 * Where pallets go: the best spots with the reason, any other one from the
 * map, a label or its code, and what the person has to know about it.
 */
export function PlaceChoice({
  choice,
  board,
  pallets,
  total = pallets.length,
  onCountChange,
  scanFor,
  restGoes = "next",
}: {
  readonly choice: PlaceChoiceState;
  readonly board: Board;
  /** Those that go now. */
  readonly pallets: readonly BoardPallet[];
  /** All of them; the others come next. */
  readonly total?: number;
  readonly onCountChange?: (count: number) => void;
  /** The label has to be read before this is done. */
  readonly scanFor?: "placed" | "moved" | undefined;
  /** What happens with those that do not fit: they come next, or get a spot of their own. */
  readonly restGoes?: "next" | "elsewhere";
}) {
  const t = useTranslations("StockPlacing.choice");
  const words = useWords();
  const { open } = useDesk();
  useChoiceLayer(choice, board, pallets);
  const { options, chosen, fits, noRoom, problem, scanned } = choice;
  const needs = useMemo(() => {
    const conditionOf = conditionReader(board.products);
    return pallets.map((one) => conditionOf(one.productId)).find(Boolean);
  }, [board.products, pallets]);

  // A click on the map is refused at the top, a typed code at its field.
  const top = useRef<HTMLDivElement>(null);
  const other = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (problem) showProblem(top.current);
  }, [problem]);

  const count =
    onCountChange && total > 1 ? (
      <NumberBox
        label={t("count", { total })}
        value={pallets.length}
        min={1}
        max={total}
        steps
        onChange={(next) => {
          if (next !== null && next >= 1 && next <= total) onCountChange(next);
        }}
      />
    ) : null;
  if (!chosen)
    return (
      <>
        {count}
        <Notice
          tone="warning"
          layout="panel"
          title={t("none", { count: pallets.length })}
        >
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {noRoom.map(({ reason, count: spots }) => (
              <li key={reason}>{t(`noRoom.${reason}`, { count: spots })}</li>
            ))}
          </ul>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => open({ at: "tidy" })}
          >
            {t("makeRoom")}
          </Button>
        </Notice>
      </>
    );

  const spot = chosen.state.place.code;
  const listed = options.some((option) => option.state === chosen.state)
    ? options
    : [chosen, ...options];
  const rest = pallets.length - fits;
  return (
    <>
      {count}
      {problem ? (
        <div ref={top}>
          <Notice tone="warning" title={problem} role="alert" />
        </div>
      ) : null}
      <Choices
        label={t("where")}
        value={chosen.state.place.id}
        options={listed.map((option) => ({
          value: option.state.place.id,
          label: option.state.place.code,
          help: words.line(
            options.includes(option) ? t(`why.${option.why}`) : t("yours"),
            option.suggested && t("suggested"),
            option.conditionUnset && t("conditionUnset"),
          ),
          side: (
            <span className="text-xs text-muted">
              {t("room", { count: option.free })}
            </span>
          ),
        }))}
        onValueChange={(id) => {
          const option = listed.find((one) => one.state.place.id === id);
          if (option) choice.choose(option.state);
        }}
      />
      <LevelChoice chosen={chosen} board={board} choice={choice} />
      <div ref={other} className="space-y-1.5">
        <ScanField
          label={t("other")}
          hint={t("otherHint")}
          onCode={(code) => {
            showProblem(other.current);
            return choice.read(code);
          }}
        />
        <p className="text-xs leading-4 text-muted">
          {t("open", { count: choice.open })}
        </p>
      </div>
      {scanFor ? (
        <p
          role="status"
          className={
            scanned ? "text-sm font-medium text-success" : "text-sm font-medium"
          }
        >
          {scanned
            ? t("scanned", { spot })
            : t("scanFirst", { spot, done: scanFor })}
        </p>
      ) : null}
      {chosen.conditionUnset && needs ? (
        <Notice
          tone="warning"
          title={t("checkCondition", {
            spot,
            code: needs,
            count: pallets.length,
          })}
        />
      ) : null}
      {rest > 0 ? (
        <Notice
          tone="accent"
          title={t(`onlySome.${restGoes}`, {
            fits,
            count: pallets.length,
            spot,
            rest,
          })}
        />
      ) : null}
    </>
  );
}
