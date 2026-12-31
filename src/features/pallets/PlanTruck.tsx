"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { SelectControl } from "@/components/ui/SelectControl";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import {
  DayField,
  useStockCommand,
  type StockCommand,
} from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { Link } from "@/i18n/navigation";
import {
  planRefs,
  type PlannedTruck,
  type PlanPage,
} from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { palletFetchPath, palletLoadPath } from "@/lib/storageMapPaths";
import { PackQuestion } from "./PackQuestion";
import { ChooseJobs } from "./PlanJobs";
import {
  asSaved,
  stopsShown,
  withJobs,
  withUncounted,
  type SavedStops,
} from "./plannedStops";
import { PlanStops } from "./PlanStops";
import { useQueuedChoices } from "./settings/useQueuedChoices";
import { TruckMeters } from "./TruckMeters";
import { TruckPicture } from "./TruckPicture";
import { useDayWords } from "./useDayWords";
import { useTruckWords } from "./useTruckWords";

interface Choices {
  readonly leavesOn: string;
  readonly sizeId: string;
  readonly buildingId: PlannedTruck["buildingId"];
  readonly stops: SavedStops;
}
/** More sizes, or sizes with names, need a list instead of three numbers. */
const MOST_IN_HEAD = 4;

/** One truck: what goes on it, whether it fits, and the order of its stops. */
export function PlanTruck({
  warehouseId,
  page: { sizes, buildings, fetch: fetches },
  truck,
  today,
  cancel,
  onCancelled,
}: {
  readonly warehouseId: string;
  readonly page: PlanPage;
  readonly truck: PlannedTruck;
  readonly today: string;
  readonly cancel: StockCommand<typeof planRefs.cancel>;
  readonly onCancelled: () => void;
}) {
  const t = useTranslations("PalletsOffice.plan");
  const mayPlan = useCan("stock", "planWork");
  const mayLoad = useCan("stock", "handleGoods");
  const words = useTruckWords();
  const { full } = useDayWords();
  const save = useStockCommand(planRefs.save);
  const seen = useStockCommand(planRefs.seen);
  // Every tap is saved by itself, one after the other, and shown at once.
  const { unsaved, choose } = useQueuedChoices<Choices>(
    ({ stops, ...set }, rev, done, refused) =>
      save.run(
        {
          warehouseId: warehouseId as PlannedArgs["warehouseId"],
          buildingId: truck.buildingId,
          shipmentId: truck.id,
          ...(rev === undefined ? {} : { rev }),
          set: {
            ...set,
            ...(stops
              ? {
                  stops: stops.map((stop) => ({
                    ...stop,
                    jobs: [...stop.jobs],
                  })),
                }
              : {}),
          },
        },
        (now) =>
          done({
            ...now,
            ...(now.rev === undefined ? {} : { version: now.rev }),
          }),
        refused,
      ),
  );
  const change = (set: Partial<Choices>) =>
    choose(set, { chosen: {}, version: truck.rev });
  const [adding, setAdding] = useState(false);
  const step = useWorkflowStep("adding", "truck-jobs", adding, () =>
    setAdding(false),
  );
  /** The jobs are chosen, and the page is on its way back to the stops. */
  const [putting, setPutting] = useState(false);
  const [asking, setAsking] = useState(false);

  const stops = stopsShown(truck.stops, unsaved.stops);
  const changeStops = (next: SavedStops) =>
    change({ stops: withUncounted(next, unsaved.stops, truck.stops) });
  const day = unsaved.leavesOn ?? truck.day;
  const size =
    sizes.find(({ id }) => id === (unsaved.sizeId ?? truck.size.id)) ??
    truck.size;
  // A size that was taken out of Settings stays with the trucks that have it.
  const offered = sizes.some(({ id }) => id === truck.size.id)
    ? sizes
    : [...sizes, truck.size];
  const inHead =
    offered.length <= MOST_IN_HEAD &&
    offered.every(({ name }) => name === undefined);
  const title = words.truck(truck.no);
  // The stops come back with the new jobs on them: a tap on them before that
  // would save them without.
  if ((adding || putting) && mayPlan)
    return (
      <ChooseJobs
        warehouseId={warehouseId}
        truckId={truck.id}
        today={today}
        onPut={(jobs) => {
          setPutting(true);
          step.complete(
            () => {
              setPutting(false);
              setAdding(false);
              changeStops(withJobs(asSaved(stops), jobs));
            },
            () => setPutting(false),
          );
        }}
      />
    );
  const { over, heavy, fewer, bigger, moved } = truck;
  // What the server said is about the truck as it was before this tap.
  const counted = Object.keys(unsaved).length === 0;
  return (
    <>
      <PageHeader
        compact
        title={title}
        meta={`${words.size(size)} · ${full(day)}`}
        backFallbackHref={ROUTES.palletPlan}
      >
        {inHead && mayPlan ? (
          <Segmented
            label={t("size")}
            value={size.id}
            options={offered.map(({ id }) => ({ value: id, label: id }))}
            onValueChange={(sizeId) => change({ sizeId })}
          />
        ) : null}
      </PageHeader>
      <div className="space-y-3">
        {moved.length ? (
          <Notice
            tone="warning"
            title={
              moved.length > 1
                ? t("left", { count: moved.length })
                : leftText(moved[0]!)
            }
            action={
              mayPlan ? (
                <Button
                  variant="outline"
                  size="sm"
                  pending={seen.busy}
                  onClick={() =>
                    seen.run(
                      {
                        warehouseId: warehouseId as PlannedArgs["warehouseId"],
                        shipmentId: truck.id,
                      },
                      () => {},
                    )
                  }
                >
                  {t("seen")}
                </Button>
              ) : null
            }
          >
            {moved.length > 1 ? (
              <ul className="space-y-1">
                {moved.map((one) => (
                  <li key={one.id}>{leftText(one)}</li>
                ))}
              </ul>
            ) : null}
          </Notice>
        ) : null}
        <TruckPicture
          pallets={size.pallets}
          stops={stops}
          label={t("picture")}
        />
        <TruckMeters
          size={size}
          pallets={
            counted
              ? truck.pallets
              : stops.reduce((sum, { pallets }) => sum + pallets, 0)
          }
          weight={truck.weight}
        />
        {counted && (over || heavy) ? (
          <Notice
            tone="warning"
            title={
              over
                ? t("over", { count: over })
                : t("heavy", { weight: words.weight(heavy) })
            }
            action={
              mayPlan ? (
                <span className="flex flex-wrap gap-2">
                  {bigger ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => change({ sizeId: bigger.id })}
                    >
                      {t("take", { size: words.size(bigger) })}
                    </Button>
                  ) : null}
                  {fewer?.stops.length ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => change({ stops: fewer.stops })}
                    >
                      {t("leaveOut", { count: fewer.pallets })}
                    </Button>
                  ) : null}
                </span>
              ) : null
            }
          />
        ) : null}
        <ErrorNotice
          message={
            (save.failure ?? seen.failure ?? cancel.failure)?.message ?? null
          }
        />
        {stops.length ? (
          <PlanStops
            stops={stops}
            day={day}
            onChange={mayPlan ? changeStops : undefined}
          />
        ) : (
          <p className="text-sm text-muted">{t("empty")}</p>
        )}
        {mayPlan ? (
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setAdding(true);
                step.enter();
              }}
            >
              <Plus aria-hidden="true" />
              {t("add")}
            </Button>
            <div className="grid grid-cols-2 gap-3">
              <DayField
                label={t("day")}
                value={day}
                min={today}
                onValueChange={(leavesOn) => {
                  // Half a date while somebody types is no day yet.
                  if (leavesOn >= today) change({ leavesOn });
                }}
              />
              {inHead ? null : (
                <Labelled text={t("size")}>
                  <SelectControl
                    label={t("size")}
                    value={size.id}
                    options={offered.map((one) => ({
                      value: one.id,
                      label: words.size(one),
                    }))}
                    placeholder={t("size")}
                    emptyLabel={t("size")}
                    size="compact"
                    onValueChange={(sizeId) => change({ sizeId })}
                  />
                </Labelled>
              )}
              {buildings.length > 1 ? (
                <Labelled text={t("building")}>
                  <SelectControl
                    label={t("building")}
                    value={unsaved.buildingId ?? truck.buildingId}
                    options={buildings.map(({ id, name }) => ({
                      value: id,
                      label: name,
                    }))}
                    placeholder={t("building")}
                    emptyLabel={t("building")}
                    size="compact"
                    onValueChange={(next) => {
                      const building = buildings.find(({ id }) => id === next);
                      if (building) change({ buildingId: building.id });
                    }}
                  />
                </Labelled>
              ) : null}
            </div>
            {truck.on ? null : (
              <Button variant="ghost" onClick={() => setAsking(true)}>
                {t("cancel")}
              </Button>
            )}
          </>
        ) : null}
      </div>
      {asking && mayPlan ? (
        <StickyActionBar placement="responsive">
          <PackQuestion
            title={t("cancelAsk", { truck: title })}
            text={t("cancelWhy")}
            busy={cancel.busy}
            onBack={() => setAsking(false)}
            answers={[
              {
                label: t("cancelNow"),
                onChoose: () =>
                  cancel.run(
                    {
                      warehouseId: warehouseId as PlannedArgs["warehouseId"],
                      shipmentId: truck.id,
                      rev: truck.rev,
                    },
                    () => cancel.complete(onCancelled),
                    () => setAsking(false),
                  ),
              },
            ]}
          />
        </StickyActionBar>
      ) : mayLoad && stops.length ? (
        <StickyActionBar placement="responsive">
          <Button asChild className="h-14 w-full text-lg">
            {fetches ? (
              <Link href={palletFetchPath({ truckId: truck.id })}>
                {t("readyToFetch")}
              </Link>
            ) : (
              <Link href={palletLoadPath(truck.id)}>{t("ready")}</Link>
            )}
          </Button>
        </StickyActionBar>
      ) : null}
    </>
  );

  function leftText({
    why,
    number,
    customer,
    day: now,
  }: PlannedTruck["moved"][number]) {
    const job = `${number}, ${customer}`;
    return now === null
      ? t(why === "DAY" ? "moved.NO_DAY" : `moved.${why}`, { job, day: "" })
      : t(`moved.${why}`, { job, day: full(now) });
  }
}
type PlannedArgs = Parameters<
  ReturnType<typeof useStockCommand<typeof planRefs.save>>["run"]
>[0];

function Labelled({
  text,
  children,
}: {
  readonly text: string;
  readonly children: React.ReactNode;
}) {
  return (
    // As `FormField` writes the label of the day beside it.
    <div className="grid min-w-0 content-start">
      <span
        aria-hidden="true"
        className="mb-label text-xs leading-[1.125rem] font-medium text-text"
      >
        {text}
      </span>
      {children}
    </div>
  );
}
