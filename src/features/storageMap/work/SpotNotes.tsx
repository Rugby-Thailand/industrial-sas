"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import type { PlacePage } from "@/lib/convex/stockApi";
import type { PlaceState } from "../../../../convex/model/stock/board";
import type { PlacedPallet } from "../data/boardStock";
import { useDesk } from "../desk/DeskContext";
import { ProblemNotes } from "./ProblemNotes";
import type { Rights } from "../parts/useRights";
import { useSay } from "./useSay";
import type { Steps } from "./useSteps";
import { groupBy } from "../parts/groupBy";

/** What somebody has to know about a spot, each with the button for it. */
export function SpotNotes({
  state,
  page,
  rights,
  steps,
}: {
  readonly state: PlaceState;
  readonly page: PlacePage | null;
  readonly rights: Rights;
  readonly steps: Steps;
}) {
  const t = useTranslations("StockWork.spot");
  const { board } = useDesk();
  const say = useSay();
  const { place, settings, seats } = state;
  const placed = (of: (one: PlacedPallet) => boolean) =>
    seats.flatMap(({ pallet }): PlacedPallet[] => {
      const one = board.stock.pallets.get(pallet.id);
      return one && of(one) ? [one] : [];
    });
  const goods = (some: readonly PlacedPallet[]) =>
    say.goods(some.map(({ pallet }) => pallet));
  const idsOf = (some: readonly PlacedPallet[]) =>
    some.map(({ pallet }) => pallet.id);
  const reserved = placed(
    ({ at, seat }) => at === state && seat.state === "reserved",
  );
  const arriving = groupBy(
    placed(({ target }) => target === state),
    ({ at, seat }) => `${at.place.code}|${seat.move}`,
  );
  const leaving = groupBy(
    placed(({ at, seat }) => at === state && seat.move !== undefined),
    ({ target, seat }) => `${target?.place.code ?? ""}|${seat.move}`,
  );
  /** The next step of a move, the same at both of its ends. */
  const step = (some: readonly PlacedPallet[], other: string): ReactNode => {
    if (!rights.move) return null;
    const moving = some[0]?.seat.move === "moving";
    const pallets = steps.of(idsOf(some));
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={steps.busy}
        aria-label={t(moving ? "placedOf" : "pickedUpOf", { spot: other })}
        onClick={() => (moving ? steps.arrive(pallets) : steps.pickUp(pallets))}
      >
        {t(moving ? "placed" : "pickedUp")}
      </Button>
    );
  };
  return (
    <>
      {state.counting ? (
        <Notice
          tone="pending"
          title={t("countingNote")}
          {...(page?.counting
            ? {
                body: t("countingBy", {
                  number: page.counting.number,
                  name: page.counting.startedBy.name,
                }),
              }
            : {})}
        />
      ) : null}
      <ProblemNotes problems={page?.problems ?? []} rights={rights} />
      {settings.closed === undefined ? null : (
        <Notice
          tone="warning"
          title={t("closedNote", { reason: settings.closed })}
          action={
            rights.places ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={steps.busy}
                onClick={() => steps.reopen(place)}
              >
                {t("reopen")}
              </Button>
            ) : null
          }
        />
      )}
      {reserved.length ? (
        <Notice
          tone="pending"
          title={t("reservedNote", { count: reserved.length })}
          action={
            rights.move ? (
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={steps.busy}
                  onClick={() => steps.release(steps.of(idsOf(reserved)))}
                >
                  {t("release")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={steps.busy}
                  onClick={() => steps.confirm(steps.of(idsOf(reserved)))}
                >
                  {t("placed")}
                </Button>
              </div>
            ) : null
          }
        />
      ) : null}
      {[...arriving].map(([key, some]) => {
        const from = some[0]!.at.place.code;
        return (
          <Notice
            key={`in ${key}`}
            tone="pending"
            title={t(
              some[0]!.seat.move === "moving" ? "onTheWay" : "comingFrom",
              { goods: goods(some), spot: from },
            )}
            action={step(some, from)}
          />
        );
      })}
      {[...leaving].map(([key, some]) => {
        const to = some[0]!.target?.place.code ?? "";
        const moving = some[0]!.seat.move === "moving";
        return (
          <Notice
            key={`out ${key}`}
            tone="pending"
            title={
              to
                ? t(moving ? "goingTo" : "willMoveTo", {
                    goods: goods(some),
                    spot: to,
                  })
                : t(moving ? "goingAway" : "willMove", { goods: goods(some) })
            }
            action={step(some, to)}
          />
        );
      })}
    </>
  );
}
