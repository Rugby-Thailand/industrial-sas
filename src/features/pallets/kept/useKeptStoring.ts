"use client";

import { useTranslations } from "next-intl";
import { useRef } from "react";
import type { KeptScan, ScanContent } from "@/lib/browser/scanOutbox";
import { nameOf, NUMBER_LOST, numbers } from "./memory";
import { palletCode, readCode } from "./readCode";
import { useOutbox } from "./useOutbox";

/** What is known of a pallet or a spot: its ID, or only what was read. */
export interface Known {
  readonly id?: string | undefined;
  readonly code?: string | undefined;
}
export const isSame = (one: Known | undefined, other: Known) =>
  (one?.id !== undefined && one.id === other.id) ||
  (one?.code !== undefined && one.code === other.code);
const PALLET = "ISAS:PALLET:1:";
const PLACE = "ISAS:LOCATION:1:";
/** The same label read twice this fast was meant once. */
const TWICE_MS = 600;

/** What a storekeeper does without a signal, one kept scan for each pallet. */
export function useKeptStoring(warehouseId: string) {
  const t = useTranslations("PalletsFloor.kept");
  const outbox = useOutbox(warehouseId);
  const last = useRef({ text: "", at: 0 });
  const stores = outbox.scans.filter(({ kind }) => kind !== "put");

  /** The scan that waits for this pallet. */
  const of = ({ id, code }: Known): KeptScan | undefined =>
    stores.find(
      ({ content, pallet }) =>
        (id !== undefined &&
          (content.palletIds?.includes(id) || pallet === PALLET + id)) ||
        (code !== undefined && pallet !== undefined
          ? (palletCode(pallet) ?? pallet) === (palletCode(code) ?? code)
          : false),
    );
  const [head] = outbox.scans;
  return {
    outbox,
    of,
    /** The one that everything waits for, when somebody has to look at it. */
    asks: head && head.kind !== "put" && head.stopped ? head : undefined,
    /**
     * The pallet is on its way to another spot already, so this one has to be
     * scanned again once it is there.
     */
    isTooLate(pallet: Known, { id, code }: Known) {
      const before = of(pallet);
      if (!before?.tried || before.stopped) return false;
      const { spot, content } = before;
      return !(
        (id !== undefined &&
          (content.locationId === id || spot === PLACE + id)) ||
        (code !== undefined && spot?.toUpperCase() === code.toUpperCase())
      );
    },
    /**
     * Keeps where a pallet stands. A later spot for the same pallet replaces
     * the one that waits. What to say when that did not work.
     */
    keep(
      kind: "putAway" | "confirm",
      pallet: Known,
      spot: Known,
      content: Pick<ScanContent, "buildingId" | "scanned"> = {},
      counted?: number,
    ): string | undefined {
      const before = of(pallet);
      if (before?.tried && !before.stopped)
        return t("already", { pallet: pallet.code ?? t("aPallet") });
      // With its number known it was seen on this phone. Else it is looked up.
      const code = pallet.code ?? nameOf(pallet.id);
      const change = {
        kind,
        pallet: pallet.id === undefined || code ? code : PALLET + pallet.id,
        spot: spot.code ?? (spot.id === undefined ? "" : PLACE + spot.id),
        content: {
          ...content,
          ...(pallet.id !== undefined && code
            ? { palletIds: [pallet.id] }
            : {}),
          ...(kind === "putAway" ? { how: "PLACE" as const } : {}),
          // Without its number or its building it is looked up as well.
          ...(kind === "putAway" && spot.id && spot.code && content.buildingId
            ? { locationId: spot.id }
            : {}),
        },
      };
      // Another spot does not change how many somebody counted before. After a
      // reload that is not known any more, and still has to be asked for.
      const amounts =
        counted === undefined ? before && numbers.get(before.id) : { counted };
      const number =
        before?.stopped === NUMBER_LOST ? undefined : before?.number;
      const kept = before
        ? outbox.instead(before, { ...change, number }, amounts)
        : outbox.keep(
            kind,
            { ...change.content, ...amounts, warehouseId },
            { pallet: change.pallet, spot: change.spot },
          );
      return kept ? undefined : t("full");
    },
    /** What was read without a signal: another pallet, or a spot. */
    read(
      scanned: string,
      then: {
        readonly onPallet: (pallet: Known) => void;
        readonly onSpot: (spot: Known) => void;
        readonly onUnknown: (said: string) => void;
        /** A number alone is one of a pallet. Next to a pallet it is a spot. */
        readonly digits?: boolean;
      },
    ) {
      const now = performance.now();
      const { text, at } = last.current;
      last.current = { text: scanned, at: now };
      if (text === scanned && now - at < TWICE_MS) return;
      const read = readCode(scanned);
      if (read.kind === "other") return then.onUnknown(t("notRead"));
      if (read.kind === "pallet")
        return then.onPallet({ id: read.id, code: nameOf(read.id) });
      if (read.kind === "place")
        return then.onSpot({ id: read.id, code: nameOf(read.id) });
      const code = palletCode(read.code, then.digits);
      if (code) then.onPallet({ code });
      else then.onSpot({ code: read.text });
    },
  };
}
export type KeptStoring = ReturnType<typeof useKeptStoring>;
