"use client";

import { CircleCheck, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { ListRow, RowList } from "@/components/ui/ListRow";
import type { LoadPage, Trucks } from "@/lib/convex/stockApi";
import { loadingOrder } from "../../../convex/model/stock/truckPlan";
import { CustomerSigns } from "./CustomerSigns";
import { comingOf, countsOf } from "./LoadRows";
import { StopMark } from "./StopMark";
import { TruckMeters } from "./TruckMeters";
import { TruckPicture, type TruckDrawing } from "./TruckPicture";
import type { Places } from "./truckPlaces";
import { useDayWords } from "./useDayWords";
import { useTruckWords } from "./useTruckWords";

type Plan = NonNullable<LoadPage["plan"]>;

/** The name of a planned truck, and what it is, for the head of its page. */
export function usePlanHead(plan: Plan | null, today: string) {
  const t = useTranslations("PalletsFloor.plan");
  const words = useTruckWords();
  const { short } = useDayWords();
  if (!plan) return null;
  return {
    title: plan.no === null ? t("loadOne") : t("load", { no: plan.no }),
    meta: [
      words.size(plan.size),
      t("stops", { count: plan.stops.length }),
      ...(plan.day === today ? [] : [short(plan.day)]),
    ].join(" · "),
  };
}

/** The planned truck, with room for every stop in its place. */
export const drawPlan = (
  plan: Plan,
  rows: LoadPage["rows"],
  places: Places,
): TruckDrawing => ({
  pallets: plan.size.pallets,
  numbered: true,
  stops: plan.stops.map((stop, i) => {
    const row = rows.find((one) => one.stop === i + 1);
    if (!row) return stop;
    const ids = row.pallets
      .flatMap(({ id, state }) => (state === "on" ? [id] : []))
      .sort((a, b) => places.indexOf(a) - places.indexOf(b));
    return { ...stop, on: ids.length, ids };
  }),
});

/** How the truck fills up: what is on, what is missing, and what goes in next. */
export function PlanOnTruck({
  truck,
  plan,
  rows,
}: {
  readonly plan: Plan;
  readonly truck: TruckDrawing;
  /** As they are shown, with what was tapped a moment ago. */
  readonly rows: LoadPage["rows"];
}) {
  const t = useTranslations("PalletsFloor.plan");
  const stops = plan.stops.map((stop, i) => {
    const row = rows.find((one) => one.stop === i + 1);
    const on = row ? countsOf(row).on : stop.on;
    const waits = row ? countsOf(row).free.length + comingOf(row) : 0;
    return { ...stop, on, waits, row, number: i + 1 };
  });
  const on = stops.reduce((sum, stop) => sum + stop.on, 0);
  const left = stops.reduce((sum, stop) => sum + stop.waits, 0);
  const next = loadingOrder(stops).find(({ waits }) => waits > 0);
  const here = next?.row ? countsOf(next.row).free.length : 0;
  return (
    <section className="space-y-2">
      <TruckPicture
        {...truck}
        loading
        label={t("on", { on, all: on + left })}
      />
      <TruckMeters size={plan.size} pallets={on} weight={null} />
      {!left ? (
        <p className="flex items-center gap-2 py-1 text-sm font-semibold text-success">
          <CircleCheck aria-hidden="true" className="size-4.5" />
          {t("allOn", { count: on })}
        </p>
      ) : plan.order === "off" || !next ? (
        <p className="py-1 text-sm">
          <b className="font-semibold">{t("toGo", { count: left })}</b>
          <span className="text-muted">{` · ${t("anyOrder")}`}</span>
        </p>
      ) : (
        <p className="flex items-center gap-2 py-1 text-sm">
          <StopMark stop={next.number} customer={next.customer} />
          <span className="min-w-0">
            <b className="font-semibold wrap-anywhere">
              {t("next", { customer: next.customer.name })}
            </b>
            <span className="text-muted">
              {` · ${here ? t("toGo", { count: here }) : t("wait", { count: next.waits })}`}
            </span>
          </span>
        </p>
      )}
    </section>
  );
}

/** Trucks that the office planned and that nothing is on yet. */
export function PlannedTrucks({
  trucks,
  today,
  onOpen,
}: {
  readonly trucks: Trucks["planned"];
  readonly today: string;
  readonly onOpen: (truckId: string) => void;
}) {
  const t = useTranslations("PalletsFloor.plan");
  const tLoad = useTranslations("PalletsFloor.load");
  const id = useId();
  const words = useTruckWords();
  const { short } = useDayWords();
  if (!trucks.length) return null;
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="text-sm font-medium text-muted">
        {t("planned")}
      </h2>
      <RowList flush>
        {trucks.map((truck) => (
          <ListRow
            key={truck.id}
            onOpen={() => onOpen(truck.id)}
            leading={
              <Truck
                aria-hidden="true"
                className="size-5 shrink-0 text-muted"
              />
            }
            title={words.truck(truck.no)}
            facts={[
              ...(truck.day === today
                ? []
                : [
                    truck.late
                      ? tLoad("late", { day: short(truck.day) })
                      : short(truck.day),
                  ]),
              t("stops", { count: truck.customers.length }),
              ...(truck.building ? [truck.building.name] : []),
            ].join(" · ")}
            status={<CustomerSigns customers={truck.customers} />}
          />
        ))}
      </RowList>
    </section>
  );
}
