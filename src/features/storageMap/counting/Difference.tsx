"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import {
  SelectControl,
  type SelectControlOption,
} from "@/components/ui/SelectControl";
import type { CountPage } from "@/lib/convex/stockApi";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { useWords } from "../parts/useWords";

type Line = CountPage["lines"][number];
type Pallet = Line["missing"][number];

/** What the person who approves decides about one spot. */
interface Decision {
  readonly reason: string;
  readonly options: readonly SelectControlOption[];
  readonly disabled: boolean;
  readonly error: string | undefined;
  readonly onReason: (reason: string) => void;
  /** Not when it is the only one: the page has a button for all of them. */
  readonly onAgain?: (() => void) | undefined;
}

/** One spot where the count is not what the system has. */
export function Difference({
  line,
  decide,
  closed = false,
}: {
  readonly line: Line;
  readonly decide?: Decision;
  /** The stock is corrected, so nothing will change any more. */
  readonly closed?: boolean;
}) {
  const t = useTranslations("StockCounting.review");
  const words = useWords();
  const id = useId();
  const { reasonText } = useStockTexts();
  const { open, show } = useDesk();
  const { listed = 0, missing, found, place, locationId, by, reason } = line;
  const changed = [...missing, ...found].filter((one) => one.changed).length;
  const pallet = (one: Pallet, kind: "missing" | "found") => (
    <li key={one.id} className="flex flex-wrap items-baseline gap-x-2">
      <Button
        type="button"
        variant="link"
        size="sm"
        className="px-0 font-medium dense:px-0"
        onClick={() => open({ at: "pallet", id: one.id })}
      >
        {one.code}
      </Button>
      <span
        className={
          kind === "missing"
            ? "text-xs font-medium text-danger"
            : "text-xs font-medium text-success"
        }
      >
        {t(kind)}
      </span>
      <span className="min-w-0 text-xs text-muted">
        {words.line(
          one.product,
          words.pieces(one.pieces, one.productId),
          kind === "found" && !closed && !one.changed
            ? one.at === undefined
              ? t("listedNowhere")
              : t("listedOn", { spot: one.at })
            : null,
        )}
      </span>
    </li>
  );
  return (
    <li data-spot={locationId} className="space-y-1.5 px-3 pt-1 pb-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <Button
          type="button"
          variant="link"
          size="sm"
          className="px-0 text-sm font-semibold dense:px-0"
          aria-label={t("showSpot", { spot: place })}
          onClick={() => show([place])}
        >
          {place}
        </Button>
        <span className="text-xs text-muted tabular-nums">
          {t("counted", {
            counted: listed - missing.length + found.length,
            listed,
          })}
        </span>
      </div>
      <ul>
        {missing.map((one) => pallet(one, "missing"))}
        {found.map((one) => pallet(one, "found"))}
      </ul>
      {changed ? (
        <p className="text-xs text-warning">
          {t("changed", { count: changed })}
        </p>
      ) : null}
      {decide ? (
        <div className="flex flex-wrap items-end gap-2">
          <FormField
            id={id}
            label={t("why")}
            error={decide.error}
            className="min-w-0 flex-[1_1_11rem]"
          >
            {(control) => (
              <SelectControl
                id={control.id}
                size="compact"
                value={decide.reason}
                options={decide.options}
                onValueChange={decide.onReason}
                placeholder={t("choose")}
                emptyLabel={t("choose")}
                invalid={decide.error !== undefined}
                describedBy={control["aria-describedby"] ?? ""}
                disabled={decide.disabled}
              />
            )}
          </FormField>
          {decide.onAgain ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={decide.disabled}
              aria-label={t("againSpot", { spot: place })}
              onClick={decide.onAgain}
            >
              {t("againOne")}
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-muted">
          {words.line(
            reason && t("reason", { reason: reasonText(reason) }),
            by && t("by", { name: by.name }),
          )}
        </p>
      )}
    </li>
  );
}
