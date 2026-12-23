"use client";

import { useTranslations } from "next-intl";

import type { BusinessClock } from "@/hooks/useBusinessClock";
import {
  dayRuns,
  receivingState,
  type SiteInput,
  type Vehicle,
} from "../../../convex/model/customers/places";

type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** A delivery site's receiving facts, worded the same wherever they show. */
export function useSiteText() {
  const t = useTranslations("CustomerWork.site");
  const day = (value: number) => t(`days.${value as Weekday}`);
  /** “Mon–Fri 08:00–11:00, 13:00–16:00 · Sat 08:00–11:00” */
  const hours = (site: SiteInput) => {
    const byDays = new Map<string, string[]>();
    for (const { days, from, to } of site.receivingHours ?? []) {
      const label = dayRuns(days)
        .map(([first, last]) =>
          first === last ? day(first) : `${day(first)}–${day(last)}`,
        )
        .join(", ");
      byDays.set(label, [...(byDays.get(label) ?? []), `${from}–${to}`]);
    }
    return (
      [...byDays]
        .map(([days, times]) => `${days} ${times.join(", ")}`)
        .join(" · ") || undefined
    );
  };
  const booking = (site: SiteInput) =>
    site.bookAheadHours === undefined
      ? undefined
      : site.bookAheadHours % 24 === 0
        ? t("bookDays", { days: site.bookAheadHours / 24 })
        : t("bookHours", { hours: site.bookAheadHours });
  const unloading = (site: SiteInput) =>
    site.unloading ? t(`unloading.${site.unloading}`) : undefined;
  return {
    day,
    vehicle: (value: Vehicle) => t(`vehicle.${value}`),
    hours,
    booking,
    unloading,
    /** What a driver has to know, each as its own short sentence. */
    facts: (site: SiteInput): readonly string[] => {
      const receives = hours(site);
      return [
        receives && t("receives", { hours: receives }),
        site.maxVehicle &&
          t("maxVehicle", { vehicle: t(`vehicle.${site.maxVehicle}`) }),
        booking(site),
        unloading(site),
      ].filter((fact) => fact !== undefined);
    },
    /** Whether they take goods right now; undefined without hours. */
    now: (site: SiteInput, clock: BusinessClock | undefined) => {
      const state =
        clock && receivingState(site.receivingHours, clock.weekday, clock.time);
      if (!state) return undefined;
      return {
        open: state.kind === "OPEN",
        text:
          state.kind === "OPEN"
            ? t("open", { until: state.until })
            : state.kind === "OPENS"
              ? t("opens", { at: state.at })
              : t("closed"),
      };
    },
  };
}
