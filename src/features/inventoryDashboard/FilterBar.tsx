"use client";

import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ListFilter,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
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
import { useFocusAfter } from "./useFocusAfter";

/** An icon action: 40 px to see, and its ::after keeps the 48 px tap target. */
export const toolbarIcon =
  "relative size-10 min-h-10! min-w-10! rounded-lg after:absolute after:-inset-1";
/** The period arrows: 32 px to see, 48 px to tap. */
const stepIcon =
  "relative size-8 min-h-8! min-w-8! text-muted after:absolute after:-inset-2";
const chip =
  "inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

/**
 * Filters, the period stepper and saved views on one row above every widget
 * they scope. While filters are on, their chips follow in one row that
 * scrolls sideways, so nobody takes filtered numbers for warehouse totals.
 */
export function FilterBar({
  ctx,
  customers,
  buildings,
  update,
  views,
}: {
  readonly ctx: DashboardContext;
  /** Names of the applied customer filters. */
  readonly customers: readonly Option[];
  readonly buildings: readonly Option[];
  readonly update: (patch: Partial<DashboardLinkState>) => void;
  /** Saved views, at the end of the row. */
  readonly views: ReactNode;
}) {
  const t = useTranslations("InventoryDashboard.filters");
  const tp = useTranslations("InventoryDashboard.period");
  const locale = useLocale();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter();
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
      without: {
        ...filters,
        customerIds: filters.customerIds.filter((value) => value !== id),
      },
    })),
    ...filters.buildingIds.map((id) => ({
      key: `b:${id}`,
      label: buildingName(id),
      without: {
        ...filters,
        buildingIds: filters.buildingIds.filter((value) => value !== id),
      },
    })),
    ...filters.storageFormats.map((format) => ({
      key: `f:${format}`,
      label: t(`formats.${format}`),
      without: {
        ...filters,
        storageFormats: filters.storageFormats.filter(
          (value) => value !== format,
        ),
      },
    })),
    ...(filters.lateOnly
      ? [
          {
            key: "late",
            label: t("lateChip"),
            without: { ...filters, lateOnly: false },
          },
        ]
      : []),
  ];
  /** The removed chip's neighbour takes focus; the filter button after the last. */
  const remove = (next: DashboardFilterState, index: number) => {
    setFilters(next);
    focusAfter(() => {
      const left =
        strip.current?.querySelectorAll<HTMLElement>("[data-filter-chip]");
      return left?.[Math.min(index, left.length - 1)] ?? filterButton.current;
    });
  };
  const name = periodName(page.period, settings.cutoffDay, locale, today);
  const label = page.resolved.ongoing ? tp("toDate", { name }) : name;
  const short = periodName(
    page.period,
    settings.cutoffDay,
    locale,
    today,
    "short",
  );
  return (
    <div className="space-y-2">
      <div
        role="toolbar"
        aria-label={t("toolbar")}
        className="flex h-10 items-center gap-2"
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
              <IconButton
                ref={filterButton}
                label={
                  active ? t("openWithCount", { count: active }) : t("open")
                }
                className={toolbarIcon}
              >
                <ListFilter aria-hidden />
                {active ? (
                  <span
                    aria-hidden
                    className="absolute -top-2 -right-2 grid h-5 min-w-5 place-items-center rounded-full border-2 border-surface bg-accent px-1 text-[11px] leading-none font-bold text-accent-contrast"
                  >
                    {active > 99 ? "99+" : active}
                  </span>
                ) : null}
              </IconButton>
            </SheetTrigger>
          }
        />
        <span className="flex min-w-0 items-center gap-0.5">
          <IconButton
            label={tp("previous")}
            variant="ghost"
            className={stepIcon}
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
                  className="relative h-10 min-h-10! min-w-0 shrink gap-1.5 rounded-full px-3 after:absolute after:-inset-y-1"
                  aria-label={tp("choose", { period: label })}
                >
                  <CalendarDays aria-hidden className="text-muted" />
                  <span className="truncate">{short}</span>
                  {page.resolved.ongoing ? (
                    <span
                      aria-hidden
                      title={tp("ongoing")}
                      className="size-1.5 shrink-0 rounded-full bg-accent"
                    />
                  ) : null}
                </Button>
              </SheetTrigger>
            }
          />
          <IconButton
            label={tp("next")}
            variant="ghost"
            className={stepIcon}
            disabled={!canStepForward(page.period, settings.cutoffDay, today)}
            onClick={() => update({ period: stepPeriod(page.period, 1) })}
          >
            <ChevronRight aria-hidden />
          </IconButton>
        </span>
        <span className="flex-1" />
        {views}
      </div>
      {active ? (
        <div
          ref={strip}
          role="group"
          aria-label={t("active")}
          className="flex [scrollbar-width:none] items-center gap-1.5 overflow-x-auto"
        >
          {chips.map((item, index) => (
            <button
              key={item.key}
              type="button"
              data-filter-chip
              onClick={() => remove(item.without, index)}
              aria-label={t("remove", { filter: item.label })}
              className={cn(
                chip,
                "max-w-[80%] border-accent bg-accent-surface font-semibold text-link",
              )}
            >
              <span className="truncate">{item.label}</span>
              <X aria-hidden className="size-3.5 shrink-0" />
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setFilters(NO_FILTERS);
              focusAfter(() => filterButton.current);
            }}
            className="min-h-9 shrink-0 rounded-md px-2 text-sm font-semibold text-link focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {t("clear")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
