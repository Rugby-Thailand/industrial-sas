"use client";

import { Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Tag } from "@/components/ui/Tag";
import { valueOf } from "@/features/storageKit";
import { useQuery } from "@/lib/convex/react";
import { loadRefs, type Trucks } from "@/lib/convex/stockApi";
import { palletLoadPath } from "@/lib/storageMapPaths";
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
            when={t("since", { time: moment(truck.since) })}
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
            when={moment(truck.leftAt)}
          />
        ))}
      </RowList>
      {more ? <p className="text-sm text-muted">{t("more")}</p> : null}
    </section>
  );
}

function TruckRow({
  truck: { id, by, building, customers },
  title,
  when,
  status,
  onOpen,
}: {
  readonly truck: Trucks["filling"][number] | Trucks["left"][number];
  readonly title: string;
  readonly when: string;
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
      facts={[when, by.name, building?.name].filter(Boolean).join(" · ")}
      status={
        // Wide enough that two customers are not read as one name.
        <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {status}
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
      }
    />
  );
}
