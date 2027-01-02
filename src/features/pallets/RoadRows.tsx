"use client";

import {
  CircleCheck,
  CircleHelp,
  ClockAlert,
  PackageCheck,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { valueOf } from "@/features/storageKit";
import { useBusinessClock, type BusinessClock } from "@/hooks/useBusinessClock";
import { useQuery } from "@/lib/convex/react";
import {
  roadRefs,
  type OnTheRoad,
  type RoadRow,
  type TruckOnTheRoad,
} from "@/lib/convex/stockApi";
import { palletRoadPath } from "@/lib/storageMapPaths";
import { cn } from "@/lib/utils";
import {
  byPart,
  isPast,
  roadPart,
  type RoadPart,
} from "../../../convex/model/stock/road";
import { CustomerMark } from "./CustomerSign";
import { CustomerSigns } from "./CustomerSigns";
import { useExpected } from "./useExpected";
import { useMoment } from "./useMoment";

/** Nobody has to tell them apart by their colour. */
const ICON: Record<RoadPart, LucideIcon> = {
  late: ClockAlert,
  today: Truck,
  later: Truck,
  open: CircleHelp,
  delivered: PackageCheck,
};

/** How many are late: “50+” where more of them are than the list has. */
function useLateCount({ moreAt }: OnTheRoad, clock: BusinessClock) {
  const format = useFormatter();
  const { organization } = useWorkspace();
  const more =
    moreAt !== null && isPast(moreAt, clock, organization?.timezone ?? "UTC");
  return (count: number) => `${format.number(count)}${more ? "+" : ""}`;
}

/** Every customer something is on its way to: who is late comes first. */
export function RoadParts({
  road,
  clock,
  onOpen,
}: {
  readonly road: OnTheRoad;
  readonly clock: BusinessClock;
  readonly onOpen: (sendingId: string) => void;
}) {
  const t = useTranslations("PalletsFloor.road");
  const format = useFormatter();
  const { organization } = useWorkspace();
  const lateCount = useLateCount(road, clock);
  const { items, more } = road;
  return (
    <div className="grid gap-4">
      {byPart(items, clock, organization?.timezone ?? "UTC").map(
        ({ part, rows }) => (
          <Part
            key={part}
            part={part}
            count={
              part === "late"
                ? lateCount(rows.length)
                : format.number(rows.length)
            }
          >
            {rows.map((row) => (
              <Row
                key={row.id}
                row={row}
                part={part}
                clock={clock}
                onOpen={() => onOpen(row.id)}
              />
            ))}
          </Part>
        ),
      )}
      {more ? <p className="text-sm text-muted">{t("more")}</p> : null}
    </div>
  );
}

function Part({
  part,
  count,
  children,
}: {
  readonly part: RoadPart;
  readonly count: string;
  readonly children: React.ReactNode;
}) {
  const t = useTranslations("PalletsFloor.road");
  const id = useId();
  const Icon = ICON[part];
  return (
    <section aria-labelledby={id}>
      <h2
        id={id}
        className={cn(
          "flex items-center gap-1.5 text-sm font-medium",
          part === "late" ? "text-danger" : "text-muted",
        )}
      >
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        {t(`parts.${part}`)}
        <span className="tabular-nums">{count}</span>
      </h2>
      <RowList flush>{children}</RowList>
    </section>
  );
}

const nameOf = (
  { customer, name }: Pick<RoadRow, "customer" | "name">,
  none: string,
) => customer?.name ?? name ?? none;

/** One customer of a truck: what, with whom, and by when. */
function Row({
  row,
  part,
  clock,
  onOpen,
}: {
  readonly row: RoadRow;
  readonly part: RoadPart;
  readonly clock: BusinessClock;
  readonly onOpen: () => void;
}) {
  const t = useTranslations("PalletsFloor.road");
  const expected = useExpected(clock);
  const moment = useMoment(clock.today);
  const { pallets, carrier, expectedAt, deliveredAt, leftAt } = row;
  return (
    <ListRow
      onOpen={onOpen}
      leading={<CustomerMark customer={row.customer} />}
      title={nameOf(row, t("noCustomer"))}
      facts={[t("pallets", { count: pallets }), carrier]
        .filter(Boolean)
        .join(" · ")}
      status={
        <span
          className={cn(
            "text-sm tabular-nums",
            part === "late" ? "font-medium text-danger" : "text-muted",
          )}
        >
          {deliveredAt !== null
            ? t("deliveredAt", { time: moment(deliveredAt) })
            : expectedAt !== null
              ? expected(expectedAt)
              : t("left", { time: moment(leftAt) })}
        </span>
      }
    />
  );
}

/** The customers of one truck, in the order of its stops. */
export function TruckStops({
  sendings,
  clock,
  onOpen,
}: {
  readonly sendings: TruckOnTheRoad["sendings"];
  readonly clock: BusinessClock;
  readonly onOpen: (sendingId: string) => void;
}) {
  const t = useTranslations("PalletsFloor.road");
  const { organization } = useWorkspace();
  return (
    <RowList flush>
      {sendings.map(({ said, ...row }) =>
        said ? (
          <ListRow
            key={row.id}
            onOpen={() => onOpen(row.id)}
            leading={<CustomerMark customer={row.customer} />}
            title={nameOf(row, t("noCustomer"))}
            facts={t("arrived", { pieces: said.pieces })}
            status={
              said.missing || said.back ? null : (
                <CircleCheck
                  role="img"
                  aria-label={t("complete")}
                  className="size-5 shrink-0 text-success"
                />
              )
            }
          />
        ) : (
          <Row
            key={row.id}
            row={row}
            part={roadPart(row, clock, organization?.timezone ?? "UTC")}
            clock={clock}
            onOpen={() => onOpen(row.id)}
          />
        ),
      )}
    </RowList>
  );
}

/** As many as fit beside it on a phone. */
const MOST_SIGNS = 4;

/**
 * What is on the road as one row that leads there, with how much is late.
 * Nothing while there is none, and so always where the step is off.
 */
export function RoadEntry({ warehouseId }: { readonly warehouseId: string }) {
  const { organization } = useWorkspace();
  const clock = useBusinessClock(organization?.timezone);
  const road = valueOf(
    useQuery(
      roadRefs.list,
      clock === undefined ? "skip" : { warehouseId, today: clock.today },
    ),
  );
  return clock && road && (road.items.length || road.more) ? (
    <RoadLine road={road} clock={clock} />
  ) : null;
}

function RoadLine({
  road,
  clock,
}: {
  readonly road: OnTheRoad;
  readonly clock: BusinessClock;
}) {
  const t = useTranslations("PalletsFloor.road");
  const { organization } = useWorkspace();
  const lateCount = useLateCount(road, clock);
  const { items, more } = road;
  const timezone = organization?.timezone ?? "UTC";
  const late = items.filter((row) => roadPart(row, clock, timezone) === "late");
  const customers = new Map(
    items.flatMap(({ customer }) =>
      customer ? [[customer.id, customer]] : [],
    ),
  );
  return (
    <RowList flush>
      <ListRow
        // With one there is nothing to choose.
        href={palletRoadPath(
          items.length === 1 && !more ? { sendingId: items[0]!.id } : {},
        )}
        leading={
          <Truck aria-hidden="true" className="size-5 shrink-0 text-link" />
        }
        title={t("title")}
        facts={
          items.length ? (
            <>
              {t("deliveries", { count: items.length, more: String(more) })}
              {late.length ? (
                <span className="font-semibold text-danger">
                  {" · "}
                  {t("late", { shown: lateCount(late.length) })}
                </span>
              ) : null}
            </>
          ) : (
            t("tooMany")
          )
        }
        status={
          <CustomerSigns
            customers={[...customers.values()].slice(0, MOST_SIGNS)}
          />
        }
      />
    </RowList>
  );
}
