"use client";

import {
  Hash,
  ListChecks,
  Pause,
  ScanLine,
  TriangleAlert,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { play } from "@/lib/browser/motion";
import { cn } from "@/lib/utils";
import type { countRefs, CountPage } from "@/lib/convex/stockApi";
import {
  NumberBox,
  type ScanAnswer,
  type StockCommand,
} from "@/features/storageKit";
import type { PlaceState } from "../../../../convex/model/stock/board";
import { fitOf, roomFor } from "../../../../convex/model/stock/fit";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { ActionTiles } from "../parts/ActionTiles";
import { TaskFailure } from "../parts/TaskFoot";
import type { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { COUNTS, isOneSpot } from "./CountParts";
import { MainButton } from "../parts/TaskParts";
import {
  compare,
  isMarks,
  markHere,
  NO_MARKS,
  type Marks,
  type Seen,
} from "./marks";
import { MarkPallets, useWhere } from "./MarkPallets";
import { isRecord, useKept } from "./useKept";
import { useScan } from "./useScan";

/** The server takes no higher number. */
const MOST = 999;
/** Numbers that can be tapped, in one row of a phone. */
const KEYS = 8;

interface Work {
  readonly number: number | null;
  /** By typing how many, or by scanning and marking each pallet. */
  readonly way: "number" | "pallets";
  readonly marks: Marks;
}
const NOTHING: Work = { number: null, way: "number", marks: NO_MARKS };
const isWork = (value: unknown): value is Work =>
  isRecord(value) &&
  (value.number === null || typeof value.number === "number") &&
  (value.way === "number" || value.way === "pallets") &&
  isMarks(value.marks);

/**
 * One spot: first how many pallets stand there, and only when that is not
 * what the system has, which ones.
 */
export function CountSpot({
  count,
  line,
  state,
  follows,
  left,
  facts,
  side,
  goTo,
  enter,
  mark,
  cancel,
  onSend,
}: {
  readonly count: CountPage;
  readonly line: CountPage["lines"][number] | undefined;
  readonly state: PlaceState;
  /** Another spot was on the screen just before this one. */
  readonly follows: boolean;
  /** Spots that are not counted yet, with this one. */
  readonly left: number;
  readonly facts: string;
  readonly side: ReactNode;
  /** False when that spot is not one of those that are left. */
  readonly goTo: (code: string) => boolean;
  /** They live longer than one spot, which is gone once it is counted. */
  readonly enter: StockCommand<typeof countRefs.enter>;
  readonly mark: StockCommand<typeof countRefs.mark>;
  readonly cancel: ReturnType<typeof useStockTask<typeof countRefs.cancel>>;
  readonly onSend: () => void;
}) {
  const t = useTranslations("StockCounting.count");
  const words = useWords();
  const { open, back, tell, warehouseId } = useDesk();
  const { place } = state;
  const spot = place.code;
  const [work, setWork, forget] = useKept(
    `${count.id}/${place.id}`,
    NOTHING,
    isWork,
  );
  const { number, marks } = work;
  const [tried, setTried] = useState(false);

  /** What was typed first. The server keeps it. */
  const entered = line?.firstNumber;
  /** Nobody may see what the system has here yet. */
  const secret = count.blind && entered === undefined;
  const way = entered === undefined ? work.way : "pallets";
  const now = compare(state, marks);
  const listed = now.expected.length;
  const where = useWhere(state);

  const add = (pallet: Seen) => {
    const known = marks.seen.some(({ id }) => id === pallet.id);
    setWork({ number, way: "pallets", marks: markHere(marks, pallet) });
    if (known) return t("noted.already", { pallet: pallet.code });
    const listedAt = where(pallet);
    return listedAt === null
      ? t(secret ? "noted.seen" : "noted.here", { pallet: pallet.code })
      : `${t("noted.found", { pallet: pallet.code })} ${listedAt}`;
  };
  const { scan, knows, late } = useScan(state, {
    add,
    onPlace: ({ place: { code } }) =>
      code === spot
        ? { text: t("thisSpot", { spot }) }
        : goTo(code)
          ? { text: t("title", { spot: code }) }
          : { text: t("notLeft"), refused: true },
  });
  // A hand scanner works everywhere on the page.
  const read = useRef({ scan, knows });
  useEffect(() => {
    read.current = { scan, knows };
  });
  useMapLayer(
    useMemo(
      () => ({
        onCode(text: string) {
          if (!read.current.knows(text)) return false;
          const say = (answer: ScanAnswer) => tell({ text: answer.text });
          const answer = read.current.scan(text, say);
          if (answer) say(answer);
          return true;
        },
      }),
      [tell],
    ),
  );

  const about = { warehouseId, countId: count.id, locationId: place.id };
  const send = (value: number) => {
    onSend();
    mark.clear();
    enter.run({ ...about, number: value }, forget);
  };
  function submit() {
    if (way === "number") {
      const value = number ?? (secret ? null : listed);
      const fine = value !== null && value >= 0 && value <= MOST;
      setTried(!fine);
      if (fine) send(value);
      return;
    }
    setTried(true);
    if (!secret && now.open.length > 0) return;
    onSend();
    enter.clear();
    mark.run(
      secret
        ? {
            ...about,
            missing: [],
            found: [],
            seen: marks.seen.map(({ id }) => id),
            firstNumber: marks.seen.length,
          }
        : {
            ...about,
            missing: [...now.missing],
            found: now.found.map(({ id }) => id),
          },
      forget,
    );
  }

  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!follows) return;
    const move = play(
      body.current,
      [
        { transform: "translateX(1rem)", opacity: 0.4 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 230 },
    );
    return () => move?.cancel();
  }, [follows]);
  useEffect(() => {
    // On a phone the keyboard would cover the page at every spot.
    if (window.matchMedia("(pointer: fine)").matches)
      body.current?.querySelector("input")?.focus();
  }, []);

  const busy = enter.busy || mark.busy;
  const single = isOneSpot(count);
  const room = Math.min(KEYS, roomFor(fitOf(place, state.settings)));
  return (
    <PanelPage
      title={t("title", { spot })}
      facts={facts}
      side={side}
      parent={COUNTS}
      onSubmit={submit}
      foot={
        <>
          {way === "number" && (secret || listed > 0) ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => send(0)}
            >
              {t("empty")}
            </Button>
          ) : null}
          <MainButton busy={busy}>
            {way === "number"
              ? number === null && !secret
                ? t("allHere", { count: listed })
                : t("next")
              : secret
                ? t("saveSeen", { count: marks.seen.length })
                : t(left > 1 ? "saveNext" : "saveLast")}
          </MainButton>
        </>
      }
    >
      <div ref={body} className="space-y-3">
        {way === "number" ? (
          <>
            {secret ? null : (
              <p className="text-sm">{t("listed", { count: listed })}</p>
            )}
            <NumberBox
              label={t("howMany", { spot })}
              hint={t("howManyHelp")}
              value={number}
              onChange={(next) => setWork({ ...work, number: next })}
              max={MOST}
              steps
              error={
                tried && secret && number === null
                  ? t("enterNumber")
                  : undefined
              }
            />
            {room > 1 ? (
              <div
                role="group"
                aria-label={t("keys")}
                className="flex gap-1.5 [--button-height:2.25rem]"
              >
                {Array.from({ length: room }, (_, i) => i + 1).map((value) => (
                  <Button
                    key={value}
                    type="button"
                    variant="outline"
                    aria-pressed={number === value}
                    className={cn(
                      "min-w-0 flex-1 px-0 tabular-nums",
                      number === value && "bg-selected font-semibold text-link",
                    )}
                    onClick={() => setWork({ ...work, number: value })}
                  >
                    {words.number(value)}
                  </Button>
                ))}
              </div>
            ) : null}
          </>
        ) : (
          <>
            {entered !== undefined ? (
              <Notice
                tone="warning"
                title={t("differs", { entered, listed })}
                body={t("differsHelp")}
              />
            ) : null}
            <MarkPallets
              state={state}
              marks={marks}
              onChange={(next) => setWork({ ...work, marks: next })}
              secret={secret}
              scan={scan}
              late={late}
            />
            {!secret && now.open.length > 0 ? (
              tried ? (
                <ErrorNotice message={t("open", { count: now.open.length })} />
              ) : null
            ) : entered !== undefined && now.total !== entered ? (
              <Notice
                tone="warning"
                title={t("notTheSame", { total: now.total, entered })}
              />
            ) : null}
          </>
        )}
        <TaskFailure task={mark.failure ? mark : enter} />
        <TaskFailure task={cancel} />
        <ActionTiles
          actions={[
            entered === undefined &&
              (way === "number"
                ? {
                    icon: secret ? ScanLine : ListChecks,
                    label: t(secret ? "short.scan" : "short.mark"),
                    said: t(secret ? "scanEach" : "markEach"),
                    onPress: () => setWork({ ...work, way: "pallets" }),
                  }
                : {
                    icon: Hash,
                    label: t("short.number"),
                    said: t("typeNumber"),
                    onPress: () => setWork({ ...work, way: "number" }),
                  }),
            {
              icon: TriangleAlert,
              label: t("short.problem"),
              said: t("problem"),
              onPress: () => open({ at: "problem", id: place.id, tab: "spot" }),
            },
            single
              ? {
                  icon: X,
                  label: t("short.cancel"),
                  said: t("cancel"),
                  danger: true,
                  onPress: () =>
                    cancel.send(
                      { warehouseId, countId: count.id },
                      t("cancelled", { number: count.number }),
                    ),
                }
              : {
                  icon: Pause,
                  label: t("short.stop"),
                  said: t("stop"),
                  onPress: () => {
                    tell({ text: t("stopped", { count: left }) });
                    back(COUNTS);
                  },
                },
          ]}
        />
      </div>
    </PanelPage>
  );
}
