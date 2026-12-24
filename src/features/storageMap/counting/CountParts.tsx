"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { Spinner } from "@/components/ui/spinner";
import type { TenantOutcome } from "@/lib/convex/ledgerState";
import type { CountPage } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage } from "../desk/pages";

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
 * The button that finishes a page, where the other one is not "Cancel". On a
 * narrow phone two long ones go below each other.
 */
export function MainButton({
  busy = false,
  onClick,
  children,
}: {
  readonly busy?: boolean;
  /** Without it, the button sends the form around it. */
  readonly onClick?: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Button
      type={onClick ? "button" : "submit"}
      className="min-w-fit"
      disabled={busy}
      {...(onClick ? { onClick } : {})}
      {...(busy ? { "data-pending": "" } : {})}
    >
      {busy ? <Spinner aria-hidden="true" /> : null}
      {children}
    </Button>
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
  const { building, buildings, open, page } = useDesk();
  const count = outcome?.ok ? outcome.value : null;
  if (count && id !== undefined) {
    const other =
      count.buildingId === building.id
        ? undefined
        : buildings.find((one) => one.id === count.buildingId);
    if (!other) return children(count);
    // The map beside this page is the one of another building.
    return (
      <PanelPage title={t("page.count")} parent={COUNTS}>
        <Notice
          tone="accent"
          title={t("elsewhere", { building: other.name })}
          action={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                open(page, { replace: true, buildingId: other.id })
              }
            >
              {t("openThere")}
            </Button>
          }
        />
      </PanelPage>
    );
  }
  const gone = <p className="text-sm text-muted">{t("countGone")}</p>;
  return (
    <PanelPage title={t("page.count")} parent={COUNTS}>
      {id === undefined ? (
        gone
      ) : (
        <DataGate outcome={outcome}>{() => gone}</DataGate>
      )}
    </PanelPage>
  );
}
