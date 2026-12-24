"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { TenantOutcome } from "@/lib/convex/ledgerState";
import type { CountPage } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import type { DeskPage } from "../desk/pages";
import { Elsewhere, NO_RECORD, OneRecord } from "../parts/OneRecord";

export const COUNTS: DeskPage = { at: "counts" };

/** Started for one spot, so it is finished with it, or cancelled at once. */
export const isOneSpot = ({
  scope,
  places,
}: Pick<CountPage, "scope" | "places">) =>
  scope.kind === "PLACE" && places === 1;

/** A filled line for a share; the text beside it says the figures. */
export function Meter({
  value,
  most,
  label,
}: {
  readonly value: number;
  readonly most: number;
  readonly label: string;
}) {
  const share = most > 0 ? Math.min(1, value / most) : 0;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={most}
      aria-valuenow={value}
      className="h-1.5 overflow-hidden rounded-full bg-data-track"
    >
      <div
        className="h-full rounded-full bg-data-1"
        style={{ width: `${share * 100}%` }}
      />
    </div>
  );
}

/**
 * One count of the open building. It waits for it, says when it is not there,
 * and shows the way to the building it belongs to.
 */
export function WithCount({
  id,
  outcome,
  children,
}: {
  readonly id: string | undefined;
  readonly outcome: TenantOutcome<CountPage | null> | undefined;
  readonly children: (count: CountPage) => ReactNode;
}) {
  const t = useTranslations("StockCounting");
  const { building, buildings } = useDesk();
  const title = t("page.count");
  return (
    <OneRecord
      outcome={id === undefined ? NO_RECORD : outcome}
      title={title}
      gone={t("countGone")}
      parent={COUNTS}
    >
      {(count) => {
        const other =
          count.buildingId === building.id
            ? undefined
            : buildings.find((one) => one.id === count.buildingId);
        return other ? (
          <Elsewhere
            title={title}
            parent={COUNTS}
            text={t("elsewhere", { building: other.name })}
            buildingId={other.id}
          />
        ) : (
          children(count)
        );
      }}
    </OneRecord>
  );
}
