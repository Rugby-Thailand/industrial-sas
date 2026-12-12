"use client";

import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ListFilter,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { SheetTrigger } from "@/components/ui/sheet";
import {
  NO_FILTERS,
  activeFilterCount,
  pickFilters,
  type DashboardFilterState,
  type DashboardLinkState,
} from "./dashboardState";
import type { DashboardContext } from "./dashboardApi";
import { FilterSheet, type Option } from "./FilterSheet";
import { PeriodSheet } from "./PeriodSheet";
import { periodBounds } from "../../../convex/model/dashboard/period";
import { canStepForward, periodName, stepPeriod } from "./period";

const chip =
  "inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-sm";

/**
 * Filters and the period stepper above every widget they scope. Chips wrap
 * onto more lines, so none sits off-screen on a phone.
 */
export function FilterBar({
  ctx,
  customers,
  buildings,
  update,
}: {
  readonly ctx: DashboardContext;
  /** Names of the applied customer filters. */
  readonly customers: readonly Option[];
  readonly buildings: readonly Option[];
  readonly update: (patch: Partial<DashboardLinkState>) => void;
}) {
  const t = useTranslations("InventoryDashboard.filters");
  const tp = useTranslations("InventoryDashboard.period");
  const locale = useLocale();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const { filters, page, settings, today } = ctx;
  const customerName = (id: string) =>
    customers.find((option) => option.id === id)?.label ?? t("customerChip");
  const buildingName = (id: string) =>
    buildings.find((option) => option.id === id)?.label ?? t("buildingChip");
  const setFilters = (next: DashboardFilterState) => update(pickFilters(next));
  const active = activeFilterCount(filters);
  const chips = [
    ...filters.customerIds.map((id) => ({
      key: `c:${id}`,
      label: customerName(id),
      remove: () =>
        setFilters({
          ...filters,
          customerIds: filters.customerIds.filter((value) => value !== id),
        }),
    })),
    ...filters.buildingIds.map((id) => ({
      key: `b:${id}`,
      label: buildingName(id),
      remove: () =>
        setFilters({
          ...filters,
          buildingIds: filters.buildingIds.filter((value) => value !== id),
        }),
    })),
    ...filters.storageFormats.map((format) => ({
      key: `f:${format}`,
      label: t(`formats.${format}`),
      remove: () =>
        setFilters({
          ...filters,
          storageFormats: filters.storageFormats.filter(
            (value) => value !== format,
          ),
        }),
    })),
    ...(filters.lateOnly
      ? [
          {
            key: "late",
            label: t("lateOnly"),
            remove: () => setFilters({ ...filters, lateOnly: false }),
          },
        ]
      : []),
  ];
  const name = periodName(page.period, settings.cutoffDay, locale, today);
  const label = page.resolved.ongoing ? tp("toDate", { name }) : name;
  return (
    <div
      role="toolbar"
      aria-label={t("toolbar")}
      className="flex flex-wrap items-center gap-1.5"
    >
      <FilterSheet
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        ctx={ctx}
        applied={filters}
        customers={customers}
        buildings={buildings}
        onApply={setFilters}
        trigger={
          <SheetTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="shrink-0 rounded-full"
            >
              <ListFilter aria-hidden />
              {active ? t("openWithCount", { count: active }) : t("open")}
            </Button>
          </SheetTrigger>
        }
      />
      <span className="flex shrink-0 items-center gap-0.5">
        <IconButton
          label={tp("previous")}
          className="rounded-full"
          disabled={
            periodBounds(stepPeriod(page.period, -1), settings.cutoffDay) ===
            null
          }
          onClick={() => update({ period: stepPeriod(page.period, -1) })}
        >
          <ChevronLeft aria-hidden />
        </IconButton>
        <PeriodSheet
          open={periodOpen}
          onOpenChange={setPeriodOpen}
          current={page.period}
          today={today}
          cutoffDay={settings.cutoffDay}
          onApply={(period) => update({ period })}
          trigger={
            <SheetTrigger asChild>
              <Button
                type="button"
                variant="outline"
                className="rounded-full font-semibold"
                aria-label={tp("choose", { period: label })}
              >
                <CalendarDays aria-hidden />
                {label}
              </Button>
            </SheetTrigger>
          }
        />
        <IconButton
          label={tp("next")}
          className="rounded-full"
          disabled={!canStepForward(page.period, settings.cutoffDay, today)}
          onClick={() => update({ period: stepPeriod(page.period, 1) })}
        >
          <ChevronRight aria-hidden />
        </IconButton>
      </span>
      {chips.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={item.remove}
          aria-label={t("remove", { filter: item.label })}
          className={`${chip} border-accent bg-accent-surface font-semibold text-link`}
        >
          <span className="truncate">{item.label}</span>
          <X aria-hidden className="size-3.5 shrink-0" />
        </button>
      ))}
      {active ? (
        <Button
          type="button"
          variant="ghost"
          className="shrink-0"
          onClick={() => setFilters(NO_FILTERS)}
        >
          {t("clear")}
        </Button>
      ) : null}
    </div>
  );
}
