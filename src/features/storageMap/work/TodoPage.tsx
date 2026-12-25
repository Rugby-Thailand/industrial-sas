"use client";

import { ChevronRight, Plus, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { preferences } from "@/lib/browser/storage";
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
import { KindTiles } from "./KindTiles";
import { spotFacts, totalsOf } from "./stockRows";
import { Ring } from "../parts/Ring";
import { useGo } from "../parts/useGo";
import { useRights } from "../parts/useRights";
import { useKindLit } from "./useKindLit";
import { useSteps } from "./useSteps";
import { StockLoading } from "./StockLoading";

/** The kind somebody chose last: most people do one kind of work. */
const KIND_KEY = "storage-map:todo";

/** What waits for somebody: the kinds of work, and one list below them. */
export function TodoPage({ tab }: { readonly tab?: string | undefined }) {
  const t = useTranslations("StockWork.todo");
  const { board, open } = useDesk();
  const go = useGo();
  const rights = useRights();
  const steps = useSteps();
  const jobs = useJobs();
  const { work, waiting, due, missing, counts, late, lists, ready } = jobs;
  const moves = waiting.moves.items;
  const together = useMemo(() => movesTogether(moves), [moves]);
  useMoveArrows(together);

  const waits = JOB_KINDS.filter((one) => jobsOf(counts, one) > 0);
  // A kind that is finished gives way to the next one.
  const asked = waits.find((one) => one === tab) ?? null;
  const [usual, setUsual] = useState(() =>
    preferences.read(
      KIND_KEY,
      (value) => JOB_KINDS.find((one) => one === value) ?? null,
      null,
    ),
  );
  const kind =
    asked ??
    waits.find((one) => one === usual) ??
    waits.find((one) => late.has(one)) ??
    waits[0] ??
    null;
  // The whole map stays in view until somebody asks for one kind.
  useKindLit(asked, jobs);

  const shown: Readonly<Record<JobList, ReactNode>> = {
    shipments: <Shipments items={waiting.shipments.items} />,
    deliveries: <DeliveriesDue items={due} rights={rights} />,
    coming: <OnTheWay items={waiting.coming.items} rights={rights} />,
    keptApart: <KeptApart items={waiting.keptApart.items} rights={rights} />,
    unplaced: <NeedSpot groups={work.unplaced} rights={rights} />,
    unmeasured: <NeedSize groups={work.unmeasured} rights={rights} />,
    reserved: <Reserved groups={work.reserved} rights={rights} steps={steps} />,
    moves: <Moves jobs={together} rights={rights} steps={steps} />,
    counts: <Counts items={waiting.counts.items} rights={rights} />,
    due: <DueForCount work={work} rights={rights} />,
    problems: <Reported items={waiting.problems.items} rights={rights} />,
    onHold: <OnHold groups={work.onHold} rights={rights} steps={steps} />,
    missing: <Missing pallets={missing} rights={rights} />,
    low: <RunningLow items={waiting.low.items} rights={rights} steps={steps} />,
    expired: <Expired groups={work.expired} />,
    expiring: <ExpiringSoon groups={work.expiring} />,
    old: <OldStock groups={work.old} />,
  };
  const settled = ready && lists.every(({ denied }) => denied === undefined);

  return (
    <PanelPage title={t("title")}>
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        {board.stock.loading ? (
          <StockLoading />
        ) : (
          <Space
            {...(rights.move ? { onOpen: () => open({ at: "tidy" }) } : {})}
          />
        )}
        <div className="ml-auto flex gap-2">
          {rights.goods ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={t("addPallets")}
              onClick={() => open({ at: "addPallets" })}
            >
              <Plus aria-hidden="true" />
              {t("add")}
            </Button>
          ) : null}
          {rights.plan ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={t("shipOut")}
              onClick={() => go.withPallets({ at: "ship" }, [])}
            >
              <Truck aria-hidden="true" />
              {t("ship")}
            </Button>
          ) : null}
        </div>
      </div>
      {kind === null ? (
        settled ? (
          <EmptyState compact title={t("nothing")} />
        ) : null
      ) : (
        <>
          <KindTiles
            counts={counts}
            late={late}
            shown={kind}
            onShow={(next) => {
              preferences.write(KIND_KEY, next);
              setUsual(next);
              open(
                // A second tap shows the whole map again.
                next === asked ? { at: "todo" } : { at: "todo", tab: next },
                { replace: true },
              );
            }}
          />
          {JOB_LISTS.map((list) =>
            kindOf(list) === kind ? (
              <Fragment key={list}>{shown[list]}</Fragment>
            ) : null,
          )}
        </>
      )}
      <ServerNote lists={lists} />
    </PanelPage>
  );
}

/** How full the building or the floor is. It opens what makes room. */
function Space({ onOpen }: { readonly onOpen?: () => void }) {
  const t = useTranslations("StockWork.sum");
  const { board, floor, now } = useDesk();
  const { places } = board.stock;
  const { percent, free } = useMemo(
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
  const figures = (
    <>
      <Ring share={percent / 100}>{`${percent}%`}</Ring>
      <span className="sr-only">{t("full", { percent })}</span>
      <span className="text-sm text-muted tabular-nums">
        {t.rich("free", {
          count: free,
          b: (chunks) => (
            <strong className="font-semibold text-text">{chunks}</strong>
          ),
        })}
      </span>
    </>
  );
  const line = "flex min-h-9 items-center gap-2";
  return onOpen ? (
    <button
      type="button"
      title={t("tidy")}
      onClick={onOpen}
      className={`${line} -my-1 cursor-pointer rounded-md py-1 pr-1 focus-ring hover:bg-raised`}
    >
      {figures}
      <ChevronRight aria-hidden="true" className="-ml-1 size-4 text-muted" />
      <span className="sr-only">{t("tidy")}</span>
    </button>
  ) : (
    <p className={line}>{figures}</p>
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
