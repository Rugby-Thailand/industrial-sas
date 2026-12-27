"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import {
  clearCode,
  fromThaiKeys,
  useStockCommand,
} from "@/features/storageKit";
import { useConvex } from "@/lib/convex/react";
import {
  fetchRefs,
  problemRefs,
  stockBoardRefs,
  type FetchReady,
} from "@/lib/convex/stockApi";

type Args = (typeof fetchRefs.fetch)["_args"];

/** What a plan asks about that somebody may answer with "anyway". */
const ASKABLE = ["TOO_EARLY", "ON_A_PLAN", "SAME_COLOUR", "OTHER_DAY"];

interface Take {
  readonly palletId: string;
  /** The code that was read, not a tap. */
  readonly scanned?: string | undefined;
  readonly anyway?: readonly string[] | undefined;
}
/** The truck said something about a pallet that goes straight onto it. */
export interface Asked extends Take {
  readonly why: string;
  readonly message: string;
}

/** Scans and taps of the fetch page, and the report of a missing pallet. */
export function useFetching({
  warehouseId,
  page,
  today,
  onDone,
  onAsk,
}: {
  readonly warehouseId: string;
  readonly page: FetchReady | undefined;
  readonly today: string | undefined;
  /** Something was fetched or reported. */
  readonly onDone: () => void;
  readonly onAsk: (asked: Asked) => void;
}) {
  const t = useTranslations("PalletsFloor.fetch");
  const convex = useConvex();
  const command = useStockCommand(fetchRefs.fetch);
  const report = useStockCommand(problemRefs.report);
  const [said, setSaid] = useState<{ text: string; bad: boolean }>();
  const latest = useRef(0);
  const bad = (text: string) => setSaid({ text, bad: true });

  function take({ palletId, scanned, anyway }: Take) {
    if (!page) return;
    setSaid(undefined);
    const code =
      scanned ?? page.list.find(({ id }) => id === palletId)?.code ?? "";
    command.run(
      {
        warehouseId: warehouseId as Args["warehouseId"],
        buildingId: page.buildingId as Args["buildingId"],
        ...(page.truck ? { truckId: page.truck.id } : {}),
        ...(today === undefined ? {} : { today }),
        palletId: palletId as Args["palletId"],
        ...(scanned === undefined ? {} : { scanned: true }),
        ...(anyway
          ? { anyway: [...anyway] as NonNullable<Args["anyway"]>[number][] }
          : {}),
      },
      ({ straight }) => {
        setSaid({
          text: t(straight ? "isOnTruck" : "isFetched", { pallet: code }),
          bad: false,
        });
        onDone();
      },
      ({ code: why, message }) => {
        if (
          ASKABLE.includes(why) &&
          !(why === "TOO_EARLY" && page.order === "must")
        )
          onAsk({ palletId, scanned, anyway, why, message });
        else bad(message);
      },
    );
  }

  /** A scanned or typed code. One after the other: a slow one never wins. */
  function scan(code: string) {
    const text = code.trim();
    if (!text || command.busy) return;
    const turn = ++latest.current;
    void (async () => {
      // A scanner types Thai letters while the keyboard is Thai.
      for (const one of new Set([text, fromThaiKeys(text)])) {
        const found = await convex
          .query(stockBoardRefs.find, { warehouseId, code: one })
          .catch(() => null);
        if (turn !== latest.current) return;
        if (!found?.ok) return bad(t("notAsked"));
        if (found.value?.kind === "pallet")
          return take({
            palletId: found.value.id,
            scanned: found.value.code,
          });
        if (found.value) return bad(t("aSpot", { place: found.value.code }));
      }
      bad(t("unknown", { code: clearCode(text) }));
    })();
  }

  /** It is not where the page says: written down, and the next one comes. */
  function notThere(palletId: string, code: string) {
    if (!page) return;
    setSaid(undefined);
    report.run(
      {
        warehouseId: warehouseId as Args["warehouseId"],
        buildingId: page.buildingId as Args["buildingId"],
        reason: "WRONG_SPOT",
        palletId: palletId as Args["palletId"],
      },
      () => {
        setSaid({ text: t("reported", { pallet: code }), bad: false });
        onDone();
      },
      ({ message }) => bad(message),
    );
  }

  return {
    take,
    scan,
    notThere,
    said,
    busy: command.busy || report.busy,
  };
}
