"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import {
  clearCode,
  fromThaiKeys,
  useStockCommand,
  type StockFailure,
} from "@/features/storageKit";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useConvex } from "@/lib/convex/react";
import { loadRefs, stockBoardRefs } from "@/lib/convex/stockApi";

type Values = NonNullable<StockFailure["values"]>;
/** What the server asks once before it puts a pallet on. */
type Asked = "SAME_COLOUR" | "OTHER_DAY";
const isAsked = (code: string): code is Asked =>
  code === "SAME_COLOUR" || code === "OTHER_DAY";

interface Put {
  readonly do: "put";
  readonly palletIds: readonly string[];
  /** The number that was read. Left out for a tap. */
  readonly scanned?: string;
  readonly pieces?: number;
  readonly anyway?: readonly Asked[];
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
  /** Nobody at the truck can pass it. */
  | { readonly ask: "stop"; readonly pallet: string; readonly reason: string };

type Wish =
  | Put
  | { readonly do: "off"; readonly palletIds: readonly string[] }
  | { readonly do: "scan"; readonly code: string }
  | { readonly do: "leave" }
  | { readonly do: "show"; readonly stage: Stage };

/** The same thing tapped twice this fast was meant once. */
const TWICE_MS = 600;
/** The question that is open, in the address. */
const ASKED = "asked";
const AGAIN_MS = 50;
/** The second of two quick taps must not answer what the first one asked. */
const SEEN_MS = 400;

/**
 * Everything somebody does at a truck, one after the other: they tap and scan
 * faster than the server answers, and only the first pallet gives the truck
 * its number. A question waits for its answer before anything goes on.
 */
export function useLoading({
  warehouseId,
  buildingId,
  truckId,
  onOpened,
  onLeft,
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
  /** The truck on the screen. Null until the first pallet is on. */
  readonly truckId: string | null;
  /** The first pallet opened a truck. */
  readonly onOpened: (truckId: string, palletIds: readonly string[]) => void;
  readonly onLeft: () => void;
}) {
  const t = useTranslations("PalletsFloor.load");
  const convex = useConvex();
  const put = useStockCommand(loadRefs.put);
  const off = useStockCommand(loadRefs.takeOff);
  const leave = useStockCommand(loadRefs.leave);
  const camera = useRef<DialogCompletionHandle>(null);
  const [said, setSaid] = useState<{
    readonly text: string;
    readonly bad: boolean;
  } | null>(null);
  /** The first is being done, or its question is on the screen. */
  const [wishes, setWishes] = useState<readonly Wish[]>([]);
  const [wish] = wishes;
  const busy = put.busy || off.busy || leave.busy;
  const stage = wish?.do === "show" && !busy ? wish.stage : null;
  const started = useRef<Wish>(undefined);
  const answer = useRef<readonly Wish[]>([]);
  const last = useRef({ what: "", at: 0 });
  const truck = useRef(truckId);
  useEffect(() => {
    truck.current = truckId;
  }, [truckId]);

  const say = (text: string, bad = true) => setSaid({ text, bad });
  const done = (instead: readonly Wish[] = []) =>
    setWishes(([, ...rest]) => [...instead, ...rest]);
  /** Somebody has to look first, so the truck does not leave by itself. */
  const stop = (instead: readonly Wish[] = []) =>
    setWishes(([, ...rest]) => [
      ...instead,
      ...rest.filter((one) => one.do !== "leave"),
    ]);

  const closed = () => {
    const asked = wish;
    // Back is still under way: a write now would look like unsaved work that
    // Back leaves behind. It has arrived once this task is over.
    setTimeout(() => {
      const next = answer.current;
      answer.current = [];
      setWishes((now) => (now[0] === asked ? [...next, ...now.slice(1)] : now));
    }, 0);
  };
  const step = useWorkflowStep(ASKED, "truck-loading", stage !== null, closed);
  /** Back closes a question. The camera is in front of it, so it goes first. */
  const enter = () => {
    // It is there already, only this render does not know it yet.
    if (new URLSearchParams(window.location.search).has(ASKED)) return;
    step.enter();
  };
  useEffect(() => {
    if (stage === null || step.active) return;
    // A write that has just ended still leaves the history, and until it has,
    // no step can be added.
    const timer = setInterval(() => {
      if (!camera.current) enter();
    }, AGAIN_MS);
    return () => clearInterval(timer);
  });

  const [seen, setSeen] = useState<Stage | null>(null);
  useEffect(() => {
    if (stage === null) return;
    const timer = setTimeout(() => setSeen(stage), SEEN_MS);
    return () => clearTimeout(timer);
  }, [stage]);

  /** The pallet a sticker or a typed number names, or what to say instead. */
  async function find(code: string) {
    const text = code.trim();
    // A scanner types Thai letters while the keyboard is Thai.
    for (const one of new Set([text, fromThaiKeys(text)])) {
      const found = await convex
        .query(stockBoardRefs.find, { warehouseId, code: one })
        .catch(() => null);
      if (!found?.ok) return t("notAsked");
      if (found.value?.kind === "pallet") return found.value;
    }
    return t("unknown", { code: clearCode(text) });
  }

  function putOn(now: Put) {
    const { palletIds, scanned, pieces, anyway } = now;
    put.run(
      {
        warehouseId,
        buildingId,
        ...(truck.current === null ? {} : { shipmentId: truck.current }),
        palletIds: [...palletIds],
        ...(scanned === undefined ? {} : { scanned: true }),
        ...(pieces === undefined ? {} : { pieces }),
        ...(anyway ? { anyway: [...anyway] } : {}),
      },
      ({ documentId, skipped = 0, left = 0 }) => {
        if (documentId !== truck.current) {
          truck.current = documentId;
          onOpened(documentId, palletIds);
        }
        if (left) say(t("tooMany", { count: left }));
        else if (skipped) say(t("skipped", { count: skipped }));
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
    );
  }

  function start(now: Wish) {
    const refused = ({ message }: StockFailure) => {
      say(message);
      stop();
    };
    if (now.do === "put") putOn(now);
    else if (now.do === "scan")
      void find(now.code).then((found) => {
        if (typeof found === "string") {
          say(found);
          stop();
        } else
          done([{ do: "put", palletIds: [found.id], scanned: found.code }]);
      });
    else if (now.do === "show")
      if (camera.current) camera.current.complete(enter);
      else enter();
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
    else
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
    if (!wish || busy || started.current === wish) return;
    started.current = wish;
    start(wish);
  });

  return {
    camera,
    /** The question that is on the screen. */
    stage,
    /** Whether it takes an answer already. */
    ready: stage !== null && seen === stage && step.active,
    said,
    /** True or false for pallets that are being put on or taken off. */
    wanted: new Map(
      wishes.flatMap((one) =>
        one.do === "put" || one.do === "off"
          ? one.palletIds.map((id) => [id, one.do === "put"] as const)
          : [],
      ),
    ),
    leaving: wishes.some((one) => one.do === "leave"),
    /** `what` was tapped at `at`. A second tap at once changes nothing. */
    tap(what: string, at: number, ...next: readonly Wish[]) {
      const again =
        last.current.what === what && at - last.current.at < TWICE_MS;
      last.current = { what, at };
      if (again) return;
      setSaid(null);
      setWishes((now) => [...now, ...next]);
    },
    scan(code: string) {
      // Who is asked something looks at the screen first.
      if (stage) return;
      setSaid(null);
      setWishes((now) => [...now, { do: "scan", code }]);
    },
    /** Another question in place of this one. */
    ask: (next: Stage) => done([{ do: "show", stage: next }]),
    /** Closes the question, and then does this. */
    answer(...next: readonly Wish[]) {
      answer.current = next;
      if (!step.back()) closed();
    },
  };
}
export type Loading = ReturnType<typeof useLoading>;
