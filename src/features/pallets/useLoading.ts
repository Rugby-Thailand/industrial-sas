"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import {
  fromThaiKeys,
  useStockCommand,
  type StockFailure,
} from "@/features/storageKit";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useConvex } from "@/lib/convex/react";
import {
  loadRefs,
  stockBoardRefs,
  type LoadPallet,
} from "@/lib/convex/stockApi";
import type { NextSign } from "../../../convex/model/stock/nextSigns";
import { useKeptPuts, type Said } from "./kept/useKeptPuts";
import { isAsked, type Asked } from "./loadAsked";
import { isPlanRefusal, type PlanRefusal } from "./PlanStop";
import { SEEN_MS } from "./Stop";

type Values = NonNullable<StockFailure["values"]>;

export interface Put {
  readonly do: "put";
  readonly palletIds: readonly string[];
  /** The number that was read. Left out for a tap. */
  readonly scanned?: string;
  readonly pieces?: number;
  /** Of which job they are, when several share the pallet. */
  readonly jobId?: string | undefined;
  readonly anyway?: readonly (Asked | "TOO_EARLY")[];
  /** The scan on this phone that it answers. */
  readonly kept?: string;
}

/** What is asked or said, in place of the list or of "Truck leaves". */
export type Stage =
  /** A pallet that is on the truck was tapped. */
  | { readonly ask: "pallet"; readonly palletId: string }
  /** Only so many of its pieces go. */
  | { readonly ask: "part"; readonly palletId: string }
  /** Rows of which some are not on yet, one after the other. */
  | {
      readonly ask: "half";
      readonly rows: readonly string[];
      /** What goes on after the answers so far. */
      readonly also: readonly string[];
    }
  | {
      readonly ask: "anyway";
      readonly why: Asked;
      readonly values: Values;
      readonly put: Put;
    }
  /** The plan of the truck says no, and only "too early" can be passed. */
  | {
      readonly ask: "plan";
      readonly code: PlanRefusal;
      readonly values: Values;
      readonly put: Put;
    }
  /** Nobody at the truck can pass it. */
  | {
      readonly ask: "stop";
      readonly pallet: string;
      readonly reason: string;
      /** It is not finished: the machine it still goes to. */
      readonly unfinished?: {
        readonly next: NextSign;
        readonly palletId: string;
      };
      /** The scan on this phone that was stopped. */
      readonly kept?: string;
    }
  /** A scan that went out later was refused, and no other question fits. */
  | { readonly ask: "kept"; readonly id: string };

export type Wish =
  | Put
  | { readonly do: "off"; readonly palletIds: readonly string[] }
  | { readonly do: "scan"; readonly code: string }
  | { readonly do: "leave" }
  /** Throws away a scan that is kept on this phone. */
  | { readonly do: "drop"; readonly id: string }
  | { readonly do: "show"; readonly stage: Stage };

/** The same thing tapped or read twice this fast was meant once. */
const TWICE_MS = 600;
/** The question that is open, in the address. */
const ASKED = "asked";
const AGAIN_MS = 50;
/** What the server names a pallet by, on a sticker and on a shelf. */
const LABEL = /^ISAS:/i;

/**
 * Everything somebody does at a truck, one after the other: they tap and scan
 * faster than the server answers, and only the first pallet gives the truck
 * its number. A question waits for its answer before anything goes on.
 */
export function useLoading({
  warehouseId,
  buildingId,
  truckId,
  pallets,
  stopped,
  onOpened,
  onLeft,
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
  /** The truck on the screen. Null until the first pallet is on. */
  readonly truckId: string | null;
  /** The pallets on the screen. */
  readonly pallets: readonly Pick<LoadPallet, "id" | "code">[];
  /** A pallet has to come off first, and the page shows nothing else. */
  readonly stopped: boolean;
  /** The first pallet opened a truck. */
  readonly onOpened: (truckId: string, palletIds: readonly string[]) => void;
  readonly onLeft: () => void;
}) {
  const t = useTranslations("PalletsFloor.load");
  const seenText = useTranslations("PalletsFloor.today");
  const convex = useConvex();
  const truck = useRef(truckId);
  useEffect(() => {
    truck.current = truckId;
  }, [truckId]);
  // Without a signal, pallets are kept on this phone: see `kept/`.
  const kept = useKeptPuts({
    ...{ warehouseId, buildingId, truckId, pallets },
    onOpened: (id, palletIds) => {
      truck.current = id;
      onOpened(id, palletIds);
    },
  });
  const put = useStockCommand(loadRefs.put, kept.outbox.journal("put"));
  const off = useStockCommand(loadRefs.takeOff);
  const leave = useStockCommand(loadRefs.leave);
  const camera = useRef<DialogCompletionHandle>(null);
  const [said, setSaid] = useState<Said | null>(null);
  /** The first is being done, or its question is on the screen. */
  const [wishes, setWishes] = useState<readonly Wish[]>([]);
  const [wish] = wishes;
  const busy = put.busy || off.busy || leave.busy;
  const stage = wish?.do === "show" && !busy ? wish.stage : null;
  const started = useRef<Wish>(undefined);
  /** The scan of which the number is being asked for. */
  const read = useRef<Wish>(undefined);
  /**
   * The question that was answered last, and what comes after it. It is never
   * taken back: for a moment the page still has a question that is over.
   */
  const answer = useRef<{
    readonly to: Wish | undefined;
    readonly next: readonly Wish[];
  }>(undefined);
  /** Somebody has to look at the screen before anything else. */
  const asksNow = () => stage !== null && answer.current?.to !== wish;
  const last = useRef({ what: "", at: 0 });

  const say = (text: string, bad = true) => setSaid({ text, bad });
  const done = (instead: readonly Wish[] = []) =>
    setWishes(([, ...rest]) => [...instead, ...rest]);
  /** Somebody has to look first, so the truck does not leave by itself. */
  const stop = (instead: readonly Wish[] = []) =>
    setWishes(([, ...rest]) => [
      ...instead,
      ...rest.filter((one) => one.do !== "leave"),
    ]);

  /** The question that needs its step. None once it has its answer. */
  const asking = useRef<Wish>(undefined);
  const closed = () => {
    const asked = wish;
    asking.current = undefined;
    // Back without an answer is one too: from here on a scan may follow.
    if (asksNow()) answer.current = { to: asked, next: [] };
    // Back is still under way: a write now would look like unsaved work that
    // Back leaves behind. It has arrived once this task is over.
    setTimeout(() => {
      const { to, next = [] } = answer.current ?? {};
      setWishes((now) =>
        now[0] === asked
          ? [...(to === asked ? next : []), ...now.slice(1)]
          : now,
      );
    }, 0);
  };
  const step = useWorkflowStep(ASKED, "truck-loading", stage !== null, closed);
  /** Back closes a question. The camera is in front of it, so it goes first. */
  const enter = () => {
    const asked = asking.current;
    if (!asked) return;
    const add = () => {
      if (asking.current !== asked) return;
      // It is there already, only this render does not know it yet.
      if (!new URLSearchParams(window.location.search).has(ASKED)) step.enter();
    };
    if (camera.current) camera.current.complete(add);
    else add();
  };
  useEffect(() => {
    if (stage === null || step.active) return;
    // While the camera is being closed no step can be added, and nobody says
    // when that is over.
    const timer = setInterval(enter, AGAIN_MS);
    return () => clearInterval(timer);
  });
  const [seen, setSeen] = useState<Stage | null>(null);
  useEffect(() => {
    if (stage === null) return;
    const timer = setTimeout(() => setSeen(stage), SEEN_MS);
    return () => clearTimeout(timer);
  }, [stage]);
  const give = (next: readonly Wish[]) => {
    answer.current = { to: wish, next };
    if (!step.back()) closed();
  };

  /** The pallet a sticker or a typed number names, or what to say instead. */
  async function find(code: string) {
    const text = code.trim();
    // A scanner types Thai letters while the keyboard is Thai.
    const read = new Set([text, fromThaiKeys(text)]);
    for (const one of read) {
      const found = await convex
        .query(stockBoardRefs.find, { warehouseId, code: one })
        .catch(() => null);
      if (!found?.ok) return t("notAsked");
      if (found.value?.kind === "pallet") return found.value;
      if (found.value) return seenText("shelf", { place: found.value.code });
    }
    // What a label holds is no number that anybody could look for.
    return [...read].some((one) => LABEL.test(one))
      ? t("notFromHere")
      : t("unknown", { code: text });
  }

  function putOn(now: Put) {
    const { palletIds, scanned, pieces, jobId, anyway } = now;
    put.run(
      {
        warehouseId,
        buildingId,
        ...(truck.current === null ? {} : { shipmentId: truck.current }),
        palletIds: [...palletIds],
        ...(scanned === undefined ? {} : { scanned: true }),
        ...(pieces === undefined ? {} : { pieces }),
        ...(jobId === undefined ? {} : { jobId }),
        ...(anyway ? { anyway: [...anyway] } : {}),
      },
      ({ documentId, skipped = 0, left = 0, room }) => {
        if (documentId !== truck.current) {
          truck.current = documentId;
          onOpened(documentId, palletIds);
        }
        if (left && room === 0) say(t("tooMany", { count: left }));
        else if (left + skipped) say(t("skipped", { count: left + skipped }));
        else if (scanned !== undefined)
          say(t("isOn", { pallet: scanned }), false);
        if (left + skipped) stop();
        else done();
      },
      ({ code, values = {}, message }) => {
        if (code === "PALLET_ON_HOLD")
          stop([
            {
              do: "show",
              stage: {
                ask: "stop",
                pallet: String(values.pallet ?? ""),
                reason: String(values.reason ?? ""),
              },
            },
          ]);
        else if (code === "PALLET_NOT_FINISHED")
          stop([
            {
              do: "show",
              stage: {
                ask: "stop",
                pallet: String(values.pallet ?? ""),
                reason: "",
                unfinished: {
                  next: values.next as NextSign,
                  palletId: String(values.palletId),
                },
              },
            },
          ]);
        else if (isPlanRefusal(code))
          stop([
            { do: "show", stage: { ask: "plan", code, values, put: now } },
          ]);
        else if (isAsked(code))
          stop([
            {
              do: "show",
              stage: { ask: "anyway", why: code, values, put: now },
            },
          ]);
        else {
          say(message);
          stop();
        }
      },
      () => {
        setSaid(kept.saidOf(now));
        stop();
      },
    );
  }

  function start(now: Wish) {
    const instead = kept.take(now);
    if (instead) {
      setSaid(instead.text ? instead : null);
      if (instead.bad) stop();
      else done();
      return;
    }
    const refused = ({ message }: StockFailure) => {
      say(message);
      stop();
    };
    if (now.do === "put") putOn(now);
    else if (now.do === "scan") {
      read.current = now;
      void find(now.code).then((found) => {
        if (read.current !== now) return;
        if (typeof found === "string") {
          say(found);
          stop();
        } else
          done([{ do: "put", palletIds: [found.id], scanned: found.code }]);
      });
    } else if (now.do === "show") {
      asking.current = now;
      enter();
    }
    // Nothing was put on yet, so there is nothing to take off or to send.
    else if (truck.current === null) done();
    else if (now.do === "off")
      off.run(
        {
          warehouseId,
          shipmentId: truck.current,
          palletIds: [...now.palletIds],
        },
        () => done(),
        refused,
      );
    else if (now.do === "leave")
      leave.run(
        { warehouseId, shipmentId: truck.current },
        () => {
          onLeft();
          done();
        },
        refused,
      );
  }
  useEffect(() => {
    if (!wish || busy) return;
    // The signal went while its number was asked for: it is kept as it is.
    const again = kept.on && read.current === wish;
    if (started.current === wish && !again) return;
    started.current = wish;
    read.current = undefined;
    start(wish);
  });
  // Taking off and leaving wait for the signal. What comes after is kept.
  const behind =
    kept.noSignal && (off.busy || leave.busy)
      ? wishes.slice(1).find((one) => one.do === "put" || one.do === "scan")
      : undefined;
  const moved = useRef<Wish>(undefined);
  const move = (one: Wish) => {
    setSaid(kept.take(one));
    setWishes((now) => now.filter((other) => other !== one));
  };
  useEffect(() => {
    if (!behind || moved.current === behind) return;
    moved.current = behind;
    move(behind);
  });

  // A kept scan that the server refused is asked about once by itself. Its line
  // on the page asks again.
  const askedKept = useRef<string>(undefined);
  const askKept = () => {
    if (!kept.asks || wish) return;
    setSaid(null);
    setWishes([{ do: "show", stage: kept.asks.stage() }]);
  };
  useEffect(() => {
    if (!kept.asks || wish || stopped) return;
    if (askedKept.current === kept.asks.id) return;
    askedKept.current = kept.asks.id;
    askKept();
  });

  /** Two of the same at once are one, from a finger and from a scanner. */
  const isAgain = (what: string, at: number) => {
    const before = last.current;
    last.current = { what, at };
    return before.what === what && at - before.at < TWICE_MS;
  };

  return {
    camera,
    /** The question that is on the screen. */
    stage,
    /** Whether it takes an answer already. */
    ready: stage !== null && seen === stage && step.active,
    // Once it is sent, it is not kept any more.
    said: said?.kept && !kept.waits ? null : said,
    kept,
    /** Asks about the kept scan that everything waits for. */
    askKept,
    /** True or false for pallets that are being put on or taken off. */
    wanted: new Map([
      ...kept.wanted.map((id) => [id, true] as const),
      ...wishes.flatMap((one) =>
        one.do === "put" || one.do === "off"
          ? one.palletIds.map((id) => [id, one.do === "put"] as const)
          : [],
      ),
    ]),
    leaving: wishes.some((one) => one.do === "leave"),
    /** `what` was tapped at `at`. A second tap at once changes nothing. */
    tap(what: string, at: number, ...next: readonly Wish[]) {
      if (isAgain(what, at)) return;
      setSaid(null);
      setWishes((now) => [...now, ...next]);
    },
    scan(code: string) {
      // Who is asked something looks at the screen first. Once that has its
      // answer, a scan waits until the question is gone, and is not lost.
      if (asksNow() || isAgain(code, performance.now())) return;
      setSaid(null);
      setWishes((now) => [...now, { do: "scan", code }]);
    },
    /** Another question in place of this one. */
    ask: (next: Stage) => done([{ do: "show", stage: next }]),
    /** Nobody has to answer any more. An answer that was given still counts. */
    close() {
      if (!step.active || !asksNow()) return;
      // Nobody saw it any more behind the stop, so it is asked again after it.
      if (stopped) askedKept.current = undefined;
      give([]);
    },
    /** Closes the question, and then does this. */
    answer(...next: readonly Wish[]) {
      // Whoever answered means it when they tap or scan the same again.
      last.current = { what: "", at: 0 };
      give(next);
    },
  };
}
export type Loading = ReturnType<typeof useLoading>;
