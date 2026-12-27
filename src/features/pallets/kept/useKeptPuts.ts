"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { isNewTruck, type KeptScan } from "@/lib/browser/scanOutbox";
import type { LoadPallet } from "@/lib/convex/stockApi";
import type { NextSign } from "../../../../convex/model/stock/nextSigns";
import { isAsked } from "../loadAsked";
import { isPlanRefusal } from "../PlanStop";
import type { Put, Stage, Wish } from "../useLoading";
import { nameOf, numbers, onSent, refusals } from "./memory";
import { palletCode, readCode } from "./readCode";
import { useKeptTexts } from "./useKeptTexts";
import { useOutbox } from "./useOutbox";

/** What to say about a tap or a scan. */
export interface Said {
  readonly text: string;
  readonly bad: boolean;
  /** Only true as long as something is kept. */
  readonly kept?: true;
}

/**
 * What a loading page does without a signal: the pallets that go on a truck
 * are kept on the phone, in order, and nothing else is. A truck that the first
 * of them has yet to open has a name of its own until then.
 */
export function useKeptPuts({
  warehouseId,
  buildingId,
  truckId,
  pallets,
  onOpened,
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
  readonly truckId: string | null;
  /** Those on the page, for the number of a scanned label. */
  readonly pallets: readonly Pick<LoadPallet, "id" | "code">[];
  readonly onOpened: (truckId: string, palletIds: readonly string[]) => void;
}) {
  const t = useTranslations("PalletsFloor.kept");
  const load = useTranslations("PalletsFloor.load");
  const { listOf } = useKeptTexts();
  const outbox = useOutbox(warehouseId);
  const { scans, on, noSignal } = outbox;
  const puts = scans.filter(({ kind }) => kind === "put");
  const truck =
    truckId ??
    puts.filter(({ content }) => isNewTruck(content.shipmentId)).at(-1)?.content
      .shipmentId;
  const here = puts.filter(({ content }) => content.shipmentId === truck);

  // The truck that this page still had no number for has one now.
  const opened =
    useRef<(id: string, palletIds: readonly string[]) => void>(undefined);
  useEffect(() => {
    opened.current = truckId === null ? onOpened : undefined;
  });
  useEffect(
    () =>
      onSent(({ scan, documentId }) => {
        if (scan.kind === "put" && isNewTruck(scan.content.shipmentId))
          opened.current?.(documentId, scan.content.palletIds ?? []);
      }),
    [],
  );

  const bad = (text: string): Said => ({ text, bad: true });

  const namesOf = (palletIds: readonly string[]) =>
    palletIds.flatMap((id) => nameOf(id) ?? []);
  const isKept = ({ palletIds, scanned }: Put): Said => ({
    text: t("isKept", {
      pallet: listOf(scanned ? [scanned] : namesOf(palletIds)),
    }),
    bad: false,
    kept: true,
  });

  /** Keeps pallets for this truck, once each. What to say about it. */
  function keep(put: Put, text?: string): Said {
    const { palletIds, scanned, pieces, jobId, anyway } = put;
    const again = ({ pallet = "", content }: KeptScan) =>
      pallet === text ||
      (!!scanned && palletCode(pallet) === scanned) ||
      (palletIds.length > 0 &&
        palletIds.every((id) => content.palletIds?.includes(id)));
    if (puts.some(again))
      return bad(
        t("already", {
          pallet: listOf(scanned ? [scanned] : namesOf(palletIds)),
        }),
      );
    const kept = outbox.keep(
      "put",
      {
        warehouseId,
        buildingId,
        ...(truck === undefined ? {} : { shipmentId: truck }),
        ...(text === undefined ? { palletIds: [...palletIds] } : {}),
        ...(scanned === undefined ? {} : { scanned: true }),
        ...(pieces === undefined ? {} : { pieces }),
        ...(jobId === undefined ? {} : { jobId }),
        ...(anyway ? { anyway: [...anyway] } : {}),
      },
      text === undefined ? {} : { pallet: text },
    );
    return kept ? isKept(put) : bad(t("full"));
  }

  function scan(scanned: string): Said {
    const read = readCode(scanned);
    if (read.kind === "other") return bad(load("notFromHere"));
    if (read.kind === "place") return bad(t("shelf"));
    const code = read.kind === "text" ? palletCode(read.code) : undefined;
    const known = pallets.find((one) =>
      read.kind === "pallet" ? one.id === read.id : one.code === code,
    );
    if (known)
      return keep({ do: "put", palletIds: [known.id], scanned: known.code });
    const said = code ?? (read.kind === "text" ? read.text : "");
    return keep({ do: "put", palletIds: [], scanned: said }, read.text);
  }

  /** Pallets that are only on this phone are not on the truck yet. */
  function takeOff(palletIds: readonly string[]): Said | null {
    const mine = here.filter(({ content }) =>
      content.palletIds?.some((id) => palletIds.includes(id)),
    );
    if (!mine.length) return noSignal ? bad(t("needsSignal")) : null;
    // The server may have these already: only it can take them off.
    if (mine.some(({ tried, stopped }) => tried && !stopped))
      return bad(t("needsSignal"));
    for (const one of mine) {
      const rest = one.content.palletIds!.filter(
        (id) => !palletIds.includes(id),
      );
      if (rest.length)
        outbox.instead(
          one,
          {
            content: { ...one.content, palletIds: rest },
            pallet: namesOf(rest).join(", "),
          },
          undefined,
        );
      else outbox.drop(one);
    }
    return { text: "", bad: false };
  }

  /** What is asked about a scan that the server did not take. */
  function stageOf({ id, requestId, content }: KeptScan): Stage {
    const { code, values = {} } = refusals.get(requestId) ?? { code: "" };
    const put: Put = {
      do: "put",
      palletIds: content.palletIds ?? [],
      kept: id,
      anyway: (content.anyway ?? []) as NonNullable<Put["anyway"]>,
    };
    if (isAsked(code)) return { ask: "anyway", why: code, values, put };
    if (isPlanRefusal(code)) return { ask: "plan", code, values, put };
    if (code === "PALLET_ON_HOLD" || code === "PALLET_NOT_FINISHED")
      return {
        ask: "stop",
        pallet: String(values.pallet ?? ""),
        reason: String(values.reason ?? ""),
        kept: id,
        ...(code === "PALLET_NOT_FINISHED"
          ? {
              unfinished: {
                next: values.next as NextSign,
                palletId: String(values.palletId),
              },
            }
          : {}),
      };
    return { ask: "kept", id };
  }

  const going = here.filter(({ stopped }) => !stopped);
  const idsOf = (some: readonly KeptScan[]) =>
    some.flatMap(({ content }) => content.palletIds ?? []);
  const byId = (id: string) => scans.find((one) => one.id === id);
  const [head] = scans;
  return {
    outbox,
    on,
    noSignal,
    /** Something waits for the truck on the screen, so it cannot leave. */
    waits: here.length > 0,
    /** Pallets that are shown as on the truck. */
    wanted: idsOf(going),
    /** Those of which the sticker was read. */
    scanned: new Set(idsOf(going.filter(({ content }) => content.scanned))),
    /** So many more go on that are not on the screen. */
    unseen: going.filter(
      ({ content }) =>
        !content.palletIds?.some((id) => pallets.some((one) => one.id === id)),
    ).length,
    /** The question that is open now, if somebody has to answer one. */
    asks:
      head?.kind === "put" && head.stopped && refusals.has(head.requestId)
        ? { id: head.requestId, stage: () => stageOf(head) }
        : null,
    byId,
    /** What to say when the signal went while it was sent. */
    saidOf: isKept,
    /**
     * Does what was wanted on this phone instead of on the server. Null for
     * what has to be sent as always.
     */
    take(wish: Wish): Said | null {
      if (wish.do === "drop" || (wish.do === "put" && wish.kept)) {
        const scan = byId(wish.do === "drop" ? wish.id : wish.kept!);
        if (scan && wish.do === "drop") outbox.drop(scan);
        else if (scan && wish.do === "put")
          outbox.instead(
            scan,
            { content: { ...scan.content, anyway: [...(wish.anyway ?? [])] } },
            numbers.get(scan.id),
          );
        return { text: "", bad: false };
      }
      if (!on) return null;
      if (wish.do === "put") return keep(wish);
      if (wish.do === "scan") return scan(wish.code);
      if (wish.do === "off") return takeOff(wish.palletIds);
      if (wish.do === "leave" && (noSignal || here.length))
        return bad(t(here.length ? "leave" : "needsSignal"));
      return null;
    },
  };
}
