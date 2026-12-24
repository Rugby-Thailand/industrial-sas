"use client";

import { useTranslations } from "next-intl";
import { Fragment, useMemo, type ReactNode } from "react";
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
  Reserved,
} from "./groups/In";
import { Moves, movesTogether } from "./groups/Moves";
import { Shipments } from "./groups/Out";
import { ServerNote } from "./groups/ServerNote";
import { ExpiringSoon, OldStock, OnHold, RunningLow } from "./groups/Stock";
import {
  JOB_KINDS,
  JOB_LISTS,
  jobsOf,
  kindOf,
  useJobs,
  type JobList,
} from "./jobs";
import { useLit } from "./ShowOnMap";
import { SpaceLine } from "./SpaceLine";
import { spotFacts, totalsOf } from "./stockRows";
import { useGo } from "../parts/useGo";
import { useRights } from "../parts/useRights";
import { useSteps } from "./useSteps";
import { StockLoading } from "./StockLoading";

const KINDS = ["all", ...JOB_KINDS] as const;

/** What waits for somebody, in the order it is usually done. */
export function TodoPage({ tab }: { readonly tab?: string | undefined }) {
  const t = useTranslations("StockWork.todo");
  const { board, floor, open, now } = useDesk();
  const go = useGo();
  const rights = useRights();
  const steps = useSteps();
  const lit = useLit();
  const { work, waiting, due, missing, counts, lists, ready } = useJobs();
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

  const shown: Readonly<Record<JobList, ReactNode>> = {
    shipments: (
      <Shipments
        items={waiting.shipments.items}
        rights={rights}
        steps={steps}
      />
    ),
    deliveries: <DeliveriesDue items={due} rights={rights} />,
    coming: <OnTheWay items={waiting.coming.items} rights={rights} />,
    unplaced: <NeedSpot groups={work.unplaced} rights={rights} />,
    unmeasured: <NeedSize groups={work.unmeasured} rights={rights} />,
    reserved: (
      <Reserved
        groups={work.reserved}
        rights={rights}
        steps={steps}
        lit={lit}
      />
    ),
    keptApart: <KeptApart items={waiting.keptApart.items} rights={rights} />,
    moves: <Moves jobs={jobs} rights={rights} steps={steps} />,
    counts: <Counts items={waiting.counts.items} rights={rights} />,
    expired: <Expired groups={work.expired} lit={lit} />,
    problems: <Reported items={waiting.problems.items} rights={rights} />,
    low: <RunningLow items={waiting.low.items} rights={rights} steps={steps} />,
    due: <DueForCount work={work} rights={rights} lit={lit} />,
    expiring: <ExpiringSoon groups={work.expiring} lit={lit} />,
    onHold: (
      <OnHold groups={work.onHold} rights={rights} steps={steps} lit={lit} />
    ),
    missing: <Missing pallets={missing} rights={rights} steps={steps} />,
    old: <OldStock groups={work.old} lit={lit} />,
  };
  // A kind that is finished shows everything again.
  const kind = JOB_KINDS.find((one) => one === tab && jobsOf(counts, one) > 0);
  const settled = ready && lists.every(({ denied }) => denied === undefined);
  const nothing = jobsOf(counts) === 0;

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
          value={kind ?? "all"}
          options={KINDS.map((value) => {
            const count = value === "all" ? 0 : jobsOf(counts, value);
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
      {JOB_LISTS.map((list) =>
        kind === undefined || kindOf(list) === kind ? (
          <Fragment key={list}>{shown[list]}</Fragment>
        ) : null,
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
