"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useChangeMotion } from "@/components/ui/changeMotion";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { countRefs, type CountPage as Count } from "@/lib/convex/stockApi";
import { useStockCommand, useStockTexts } from "@/features/storageKit";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { TaskFailure } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { COUNTS, isOneSpot, WithCount } from "./CountParts";
import { MainButton } from "../parts/TaskParts";
import { CountSpot } from "./CountSpot";
import {
  floorName,
  NO_ROUND,
  nextStop,
  roundOf,
  startingWith,
} from "../parts/walk";

/**
 * Counting, one spot after the other. The spot is in the address, so a reload
 * and the way back find it again; which ones are left comes from the server,
 * so several people can walk past the same count.
 */
export function CountPage({
  id,
  tab,
}: {
  readonly id?: string | undefined;
  readonly tab?: string | undefined;
}) {
  const { board, warehouseId, open } = useDesk();
  const { byId, byCode } = board.stock;
  const { counting } = board.marks;
  const left = useMemo(
    () =>
      counting.flatMap(({ countId, status, placeId }) =>
        countId === id && status !== "COUNTED"
          ? (byId.get(placeId)?.place.code ?? [])
          : [],
      ),
    [counting, id, byId],
  );
  const asked = tab === undefined ? undefined : byId.get(tab)?.place.code;
  const [round, setRound] = useState(NO_ROUND);
  if (
    left.length > 0 &&
    (round === NO_ROUND ||
      (asked !== undefined &&
        left.includes(asked) &&
        !round.stops.includes(asked)))
  )
    setRound(roundOf(board.layout, startingWith(left, asked)));

  /**
   * The spot this person counts. Once it is no longer left, they go on; the
   * list of the spots can be here before the answer to what they sent.
   */
  const [saved, setSaved] = useState<string | null>(null);
  const isSaved = tab !== undefined && saved === tab && !left.includes(asked!);
  const code =
    asked === undefined
      ? round.stops.find((stop) => left.includes(stop))
      : isSaved
        ? (nextStop(round.stops, left, asked) ?? undefined)
        : asked;
  const placeId = code === undefined ? undefined : byCode.get(code)?.place.id;
  const next = code === undefined ? null : nextStop(round.stops, left, code);
  useEffect(() => {
    if (placeId !== undefined && placeId !== tab)
      open({ at: "count", id, tab: placeId }, { replace: true });
  }, [placeId, tab, id, open]);

  const about = id === undefined ? "skip" : { warehouseId, countId: id };
  const live = useQuery(
    countRefs.get,
    about === "skip" || placeId === undefined
      ? about
      : { ...about, locationId: placeId },
  );
  // Asked for early, so the next spot is there at once.
  const nextId = next === null ? undefined : byCode.get(next)?.place.id;
  useQuery(
    countRefs.get,
    about === "skip" || nextId === undefined
      ? "skip"
      : { ...about, locationId: nextId },
  );
  const [known, setKnown] = useState(live);
  if (live !== undefined && live !== known) setKnown(live);
  return (
    <WithCount id={id} outcome={live ?? known}>
      {(count) => (
        <OneCount
          count={count}
          line={live?.ok ? live.value?.lines[0] : undefined}
          code={code}
          left={left}
          round={round}
          next={next}
          finished={isSaved && left.length === 0}
          onSend={setSaved}
        />
      )}
    </WithCount>
  );
}

function NotOpen({ count }: { readonly count: Count }) {
  const t = useTranslations("StockCounting.count");
  const { errorText } = useStockTexts();
  const { open } = useDesk();
  return (
    <PanelPage
      title={count.number}
      parent={COUNTS}
      foot={
        <MainButton
          onClick={() =>
            open({ at: "countReview", id: count.id }, { replace: true })
          }
        >
          {t("see")}
        </MainButton>
      }
    >
      <p className="text-sm">
        {errorText("COUNT_NOT_OPEN", { number: count.number })}
      </p>
    </PanelPage>
  );
}

/**
 * The commands live here: the list of the spots, and the count itself, can be
 * in their next state before the answer to what was sent is here.
 */
function OneCount({
  count,
  line,
  code,
  left,
  round,
  next,
  finished,
  onSend,
}: {
  readonly count: Count;
  readonly line: Count["lines"][number] | undefined;
  /** The spot on the page; none when nothing is left. */
  readonly code: string | undefined;
  readonly left: readonly string[];
  readonly round: typeof NO_ROUND;
  readonly next: string | null;
  /** This person has just counted the last spot. */
  readonly finished: boolean;
  readonly onSend: (placeId: string) => void;
}) {
  const t = useTranslations("StockCounting.count");
  const locale = useLocale();
  const words = useWords();
  const { eventText } = useStockTexts();
  const { board, warehouseId, open, back, tell } = useDesk();
  const { byCode } = board.stock;
  const mayApprove = useCan("stock", "approveStock");
  const enter = useStockCommand(countRefs.enter);
  const mark = useStockCommand(countRefs.mark);
  const finish = useStockCommand(countRefs.finish);
  const cancel = useStockTask(countRefs.cancel);
  const isOpen = count.status === "OPEN";
  const known = line?.firstNumber !== undefined;
  const { id, blind, scope, number, places, counted } = count;

  const goTo = (to: string) => {
    if (!left.includes(to)) return false;
    enter.clear();
    mark.clear();
    open({ at: "count", id, tab: byCode.get(to)!.place.id }, { replace: true });
    return true;
  };
  const pick = useRef(goTo);
  useEffect(() => {
    pick.current = goTo;
  });
  const legend = t("legend");
  const notLeft = t("notLeft");
  useMapLayer(
    useMemo(() => {
      if (!isOpen) return null;
      const open = new Set(left);
      return {
        filter: { places: open },
        selected: code === undefined ? [] : [code],
        route: {
          ...round,
          done: new Set(round.stops.filter((stop) => !open.has(stop))),
        },
        ...(blind
          ? { hidden: new Set(left.filter((one) => one !== code || !known)) }
          : {}),
        legend,
        onPick(to: string | null) {
          if (to !== null && !pick.current(to)) tell({ text: notLeft });
          return true;
        },
      };
    }, [isOpen, left, code, round, blind, known, legend, notLeft, tell]),
  );

  const end = () =>
    finish.run({ warehouseId, countId: id }, ({ historyId }) =>
      finish.complete(() => {
        const review = { at: "countReview", id } as const;
        if (historyId === undefined) {
          if (!mayApprove) tell({ text: t("waits") });
          // Whoever approves goes on with the differences.
          if (mayApprove || !isOneSpot(count)) open(review, { replace: true });
          else back(COUNTS);
          return;
        }
        tell({
          text: isOneSpot(count)
            ? t("spotCounted", { spot: scope.name ?? "" })
            : eventText({
                key: "counts.asListed",
                values: { number, places },
              }),
          historyId,
        });
        back(COUNTS);
      }),
    );
  const last = useRef(end);
  useEffect(() => {
    last.current = end;
  });
  useEffect(() => {
    if (finished && isOpen) last.current();
  }, [finished, isOpen]);

  const closing = finish.busy || cancel.busy;
  const state = code === undefined ? undefined : byCode.get(code);
  const spotFrame = useChangeMotion<HTMLDivElement>(
    state?.place.id,
    [
      { transform: "translateX(1rem)", opacity: 0.4 },
      { transform: "none", opacity: 1 },
    ],
    { duration: 230, easing: "ease-out" },
    isOpen && state !== undefined && left.includes(code ?? ""),
  );
  if (!isOpen && !closing) return <NotOpen count={count} />;
  if (!isOpen || left.length === 0)
    return (
      <PanelPage
        title={number}
        facts={cancel.busy ? undefined : t("allCounted", { count: places })}
        parent={COUNTS}
        foot={
          <MainButton busy={closing} onClick={end}>
            {t("finish")}
          </MainButton>
        }
      >
        <TaskFailure task={finish} />
      </PanelPage>
    );
  if (code === undefined || !state) return null;
  const skip = next !== null && (
    <Button type="button" variant="ghost" size="sm" onClick={() => goTo(next)}>
      {t("skip")}
    </Button>
  );
  if (!left.includes(code))
    return (
      <PanelPage
        title={t("title", { spot: code })}
        parent={COUNTS}
        foot={
          <MainButton onClick={() => goTo(next ?? left[0]!)}>
            {t("nextSpot")}
          </MainButton>
        }
      >
        <Notice
          tone="accent"
          title={
            line?.by
              ? t("countedBy", { name: line.by.name })
              : t("countedAlready")
          }
        />
      </PanelPage>
    );
  return (
    <div ref={spotFrame}>
      <CountSpot
        key={state.place.id}
        count={count}
        line={line}
        state={state}
        left={left.length}
        facts={words.line(
          places > 1 && t("spotOf", { spot: counted + 1, spots: places }),
          number,
          floorName(board.layout, state.place.floor, locale) ??
            (board.layout.floors.length > 1 &&
              t("floor", { n: state.place.floor })),
        )}
        side={skip}
        goTo={goTo}
        enter={enter}
        mark={mark}
        cancel={cancel}
        onSend={() => onSend(state.place.id)}
      />
    </div>
  );
}
