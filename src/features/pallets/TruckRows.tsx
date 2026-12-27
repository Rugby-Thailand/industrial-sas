"use client";

import { Factory, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Tag } from "@/components/ui/Tag";
import { valueOf } from "@/features/storageKit";
import { useQuery } from "@/lib/convex/react";
import {
  arrivalRefs,
  loadRefs,
  type Trucks,
  type WaitingTrucks,
} from "@/lib/convex/stockApi";
import { palletArrivalPath, palletLoadPath } from "@/lib/storageMapPaths";
import { cn } from "@/lib/utils";
import { CustomerSign, hasSign } from "./CustomerSign";
import { useMoment } from "./useMoment";

export const useTrucks = (warehouseId: string, today: string | undefined) =>
  valueOf(
    useQuery(
      loadRefs.open,
      today === undefined ? "skip" : { warehouseId, today },
    ),
  );

/**
 * On the loading page itself a truck opens in place; from other pages it is a
 * link there. The page would not hear of a link to its own address.
 */
type OnOpen = (truckId: string) => void;

/** Trucks that somebody fills now. A tap goes on with one, on any phone. */
export function FillingTrucks({
  trucks,
  more,
  today,
  onOpen,
}: {
  readonly trucks: Trucks["filling"];
  /** There are more than these. */
  readonly more?: boolean | undefined;
  readonly today: string;
  readonly onOpen?: OnOpen;
}) {
  const t = useTranslations("PalletsFloor.trucks");
  const id = useId();
  const moment = useMoment(today);
  if (!trucks.length) return null;
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="text-sm font-medium text-muted">
        {t("filling")}
      </h2>
      <RowList flush>
        {trucks.map((truck) => (
          <TruckRow
            key={truck.id}
            truck={truck}
            onOpen={onOpen}
            title={t("on", { count: truck.pallets })}
            facts={factsOf(truck, t("since", { time: moment(truck.since) }))}
            status={
              truck.stopped ? <Tag tone="danger">{t("stopped")}</Tag> : null
            }
          />
        ))}
      </RowList>
      {more ? <p className="text-sm text-muted">{t("more")}</p> : null}
    </section>
  );
}

/** A truck that is gone: what it took, and the way to "It has not left". */
export function LeftTrucks({
  trucks,
  more,
  today,
  onOpen,
}: {
  readonly trucks: Trucks["left"];
  /** There are more than these. */
  readonly more?: boolean | undefined;
  readonly today: string;
  readonly onOpen?: OnOpen;
}) {
  const t = useTranslations("PalletsFloor.trucks");
  const id = useId();
  const moment = useMoment(today);
  if (!trucks.length) return null;
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="text-sm font-medium text-muted">
        {t("left")}
      </h2>
      <RowList flush>
        {trucks.map((truck) => (
          <TruckRow
            key={truck.id}
            truck={truck}
            onOpen={onOpen}
            title={t("pallets", { count: truck.pallets })}
            facts={factsOf(truck, moment(truck.leftAt))}
          />
        ))}
      </RowList>
      {more ? <p className="text-sm text-muted">{t("more")}</p> : null}
    </section>
  );
}

/**
 * The trucks of which nobody said yet what arrived, as one row that leads to
 * them. Nothing while none waits, and so always where the step is off.
 */
export function ArrivalsRow({
  warehouseId,
  today,
}: {
  readonly warehouseId: string;
  readonly today: string;
}) {
  const t = useTranslations("PalletsFloor.arrive");
  const waiting = valueOf(useQuery(arrivalRefs.open, { warehouseId, today }));
  if (!waiting?.items.length) return null;
  const { items } = waiting;
  const customers = new Map(
    items.flatMap((truck) => truck.customers.map((one) => [one.id, one])),
  );
  return (
    <RowList flush>
      <ListRow
        // With one truck there is nothing to choose.
        href={palletArrivalPath(items.length === 1 ? items[0]!.id : undefined)}
        leading={
          <Factory aria-hidden="true" className="size-5 shrink-0 text-link" />
        }
        title={t("ask")}
        facts={t("trucks", {
          count: items.length,
          more: String(waiting.more),
        })}
        status={<Signs customers={[...customers.values()]} />}
      />
    </RowList>
  );
}

/** The same trucks one by one, the oldest first. */
export function WaitingRows({
  waiting: { items, more },
  today,
  onOpen,
}: {
  readonly waiting: WaitingTrucks;
  readonly today: string;
  readonly onOpen: OnOpen;
}) {
  const t = useTranslations("PalletsFloor.arrive");
  const tTrucks = useTranslations("PalletsFloor.trucks");
  const moment = useMoment(today);
  return (
    <>
      <RowList flush>
        {items.map((truck) => (
          <TruckRow
            key={truck.id}
            truck={truck}
            onOpen={onOpen}
            title={tTrucks("pallets", { count: truck.pallets })}
            facts={t("left", { time: moment(truck.leftAt) })}
          />
        ))}
      </RowList>
      {more ? <p className="text-sm text-muted">{tTrucks("more")}</p> : null}
    </>
  );
}

const factsOf = (
  { by, building }: Trucks["filling"][number] | Trucks["left"][number],
  when: string,
) => [when, by.name, building?.name].filter(Boolean).join(" · ");

function TruckRow({
  truck: { id, customers },
  title,
  facts,
  status,
  onOpen,
}: {
  readonly truck: Pick<Trucks["left"][number], "id" | "customers">;
  readonly title: string;
  readonly facts: string;
  readonly status?: ReactNode;
  readonly onOpen: OnOpen | undefined;
}) {
  return (
    <ListRow
      {...(onOpen
        ? { onOpen: () => onOpen(id) }
        : { href: palletLoadPath(id) })}
      leading={
        <Truck aria-hidden="true" className="size-5 shrink-0 text-link" />
      }
      title={title}
      facts={facts}
      status={<Signs customers={customers}>{status}</Signs>}
    />
  );
}

function Signs({
  customers,
  children,
}: {
  readonly customers: Trucks["left"][number]["customers"];
  readonly children?: ReactNode;
}) {
  return (
    // Wide enough that two customers are not read as one name.
    <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      {children}
      {customers.map((customer) => (
        <span key={customer.id} title={customer.name}>
          <CustomerSign customer={customer} size={20} />
          <span
            className={cn(
              hasSign(customer)
                ? "sr-only"
                : "block max-w-24 truncate text-xs text-muted",
            )}
          >
            {customer.name}
          </span>
        </span>
      ))}
    </span>
  );
}
