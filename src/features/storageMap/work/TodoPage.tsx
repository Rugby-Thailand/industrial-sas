"use client";

import { useTranslations } from "next-intl";
import { useMemo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Segmented } from "@/components/ui/Segmented";
import type { MapArrow } from "../engine/types";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import {
  Counts,
  DueForCount,
  Expired,
  Missing,
  Reported,
} from "./groups/Checks";
import {
  DeliveriesDue,
  KeptApart,
  NeedSize,
  NeedSpot,
  OnTheWay,
  palletsIn,
  Reserved,
} from "./groups/In";
import { Moves, movesTogether } from "./groups/Moves";
import { Shipments } from "./groups/Out";
import { ServerNote } from "./groups/ServerNote";
import { ExpiringSoon, OldStock, OnHold, RunningLow } from "./groups/Stock";
import { useLit } from "./ShowOnMap";
import { SpaceLine } from "./SpaceLine";
import { spotFacts, totalsOf } from "./stockRows";
import { useGo } from "./useGo";
import { useRights } from "./useRights";
import { useSteps } from "./useSteps";
import { useWaiting } from "./useWaiting";
import { useWork } from "./useWork";
import { StockLoading } from "./StockLoading";

const KINDS = ["all", "out", "in", "moves", "checks"] as const;
type Kind = (typeof KINDS)[number];

/** What waits for somebody, in the order it is usually done. */
export function TodoPage({ tab }: { readonly tab?: string | undefined }) {
  const t = useTranslations("StockWork.todo");
  const { board, floor, open, today, now } = useDesk();
  const go = useGo();
  const rights = useRights();
  const steps = useSteps();
  const lit = useLit();
  const work = useWork();
  const waiting = useWaiting();
  const { places } = board.stock;
  const totals = useMemo(
    () =>
      totalsOf(
        places
          .filter(
            ({ place }) => floor === null || String(place.floor) === floor,
          )
          .map((state) => spotFacts(state, now)),
      ),
    [places, floor, now],
  );
  const moves = waiting.moves.items;
  const jobs = useMemo(() => movesTogether(moves), [moves]);
  useMoveArrows(jobs);

  // Only asked for: somebody still has to order it. That is not due.
  const due = waiting.deliveries.items.filter(
    ({ status, expectedOn }) => status === "EXPECTED" && expectedOn <= today,
  );
  const { missing } = board.unplaced;
  /** How many jobs, their kind, and the list that shows them. */
  const groups: readonly (readonly [
    Exclude<Kind, "all">,
    number,
    ReactNode,
  ])[] = [
    [
      "out",
      waiting.shipments.items.length,
      <Shipments
        key="shipments"
        items={waiting.shipments.items}
        rights={rights}
        steps={steps}
      />,
    ],
    [
      "in",
      due.length,
      <DeliveriesDue key="deliveries" items={due} rights={rights} />,
    ],
    [
      "in",
      waiting.coming.items.length,
      <OnTheWay key="coming" items={waiting.coming.items} rights={rights} />,
    ],
    [
      "in",
      palletsIn(work.unplaced),
      <NeedSpot key="spot" groups={work.unplaced} rights={rights} />,
    ],
    [
      "in",
      palletsIn(work.unmeasured),
      <NeedSize key="size" groups={work.unmeasured} rights={rights} />,
    ],
    [
      "in",
      palletsIn(work.reserved),
      <Reserved
        key="reserved"
        groups={work.reserved}
        rights={rights}
        steps={steps}
        lit={lit}
      />,
    ],
    [
      "in",
      waiting.keptApart.items.length,
      <KeptApart key="kept" items={waiting.keptApart.items} rights={rights} />,
    ],
    [
      "moves",
      moves.length,
      <Moves key="moves" jobs={jobs} rights={rights} steps={steps} />,
    ],
    [
      "checks",
      waiting.counts.items.length,
      <Counts key="counts" items={waiting.counts.items} rights={rights} />,
    ],
    [
      "checks",
      work.expired.length,
      <Expired key="expired" groups={work.expired} lit={lit} />,
    ],
    [
      "checks",
      waiting.problems.items.length,
      <Reported
        key="reported"
        items={waiting.problems.items}
        rights={rights}
      />,
    ],
    [
      "checks",
      waiting.low.items.length,
      <RunningLow
        key="low"
        items={waiting.low.items}
        rights={rights}
        steps={steps}
      />,
    ],
    [
      "checks",
      // One round, however many spots it has.
      work.due.length ? 1 : 0,
      <DueForCount key="due" work={work} rights={rights} lit={lit} />,
    ],
    [
      "checks",
      work.expiring.length,
      <ExpiringSoon key="expiring" groups={work.expiring} lit={lit} />,
    ],
    [
      "checks",
      work.onHold.length,
      <OnHold
        key="hold"
        groups={work.onHold}
        rights={rights}
        steps={steps}
        lit={lit}
      />,
    ],
    [
      "checks",
      missing.length,
      <Missing key="missing" pallets={missing} rights={rights} steps={steps} />,
    ],
    [
      "checks",
      work.old.length,
      <OldStock key="old" groups={work.old} lit={lit} />,
    ],
  ];
  const jobsOf = (kind: Kind) =>
    groups.reduce((sum, [of, count]) => sum + (of === kind ? count : 0), 0);
  // A kind that is finished shows everything again.
  const kind = KINDS.find((one) => one === tab && jobsOf(one) > 0) ?? "all";
  const lists = Object.values(waiting);
  const settled =
    !board.stock.loading &&
    !board.unplacedLoading &&
    lists.every(({ loading, denied }) => !loading && denied === undefined);
  const nothing = groups.every(([, count]) => count === 0);

  return (
    <PanelPage
      title={t("title")}
      foot={
        <>
          {rights.goods ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => open({ at: "addPallets" })}
            >
              {t("addPallets")}
            </Button>
          ) : null}
          {rights.plan ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => go.withPallets({ at: "ship" }, [])}
            >
              {t("shipOut")}
            </Button>
          ) : null}
        </>
      }
    >
      {board.stock.loading ? (
        <StockLoading />
      ) : (
        <SpaceLine
          totals={totals}
          side={
            rights.move ? (
              <Button
                type="button"
                variant="link"
                size="sm"
                className="min-h-7 px-0 dense:px-0"
                onClick={() => open({ at: "tidy" })}
              >
                {t("tidy")}
              </Button>
            ) : null
          }
        />
      )}
      {nothing ? (
        settled ? (
          <EmptyState compact title={t("nothing")} />
        ) : null
      ) : (
        <Segmented
          fill
          label={t("show")}
          value={kind}
          options={KINDS.map((value) => {
            const count = jobsOf(value);
            return {
              value,
              disabled: value !== "all" && count === 0,
              label: (
                <>
                  {t(`kinds.${value}`)}
                  {count ? (
                    <span className="text-xs text-muted tabular-nums">
                      {count}
                    </span>
                  ) : null}
                </>
              ),
            };
          })}
          onValueChange={(next) =>
            open(next === "all" ? { at: "todo" } : { at: "todo", tab: next }, {
              replace: true,
            })
          }
          // Five words and their numbers have to fit on 320 px.
          className="[&_label]:flex-auto [&_label]:gap-1 [&_label]:px-1 [&_label]:text-[0.8125rem]"
        />
      )}
      {groups.map(([of, , list]) =>
        kind === "all" || of === kind ? list : null,
      )}
      <ServerNote lists={lists} />
    </PanelPage>
  );
}

/** Moves that are planned or under way, as arrows on the map. */
function useMoveArrows(jobs: ReturnType<typeof movesTogether>) {
  useMapLayer(
    useMemo(() => {
      const arrows = jobs.flatMap(({ items }): MapArrow[] => {
        const { from, to } = items[0]!;
        return from && to
          ? [{ from: from.code, to: to.code, kind: "underway" }]
          : [];
      });
      return arrows.length ? { arrows } : null;
    }, [jobs]),
  );
}
