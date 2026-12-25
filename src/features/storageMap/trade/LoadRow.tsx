"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { shipmentRefs, type ShipmentPage } from "@/lib/convex/stockApi";
import { useStockCommand } from "../data/useStockCommand";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk, usePoint } from "../desk/DeskContext";
import { Person } from "../parts/Person";
import { TickRow } from "../parts/TickRow";
import { usePalletWords } from "../parts/usePalletWords";
import { useWords } from "../parts/useWords";

export type LoadPallet = ShipmentPage["pallets"][number];
/** Ticks a pallet from outside its row, such as by a scan. */
export type Ticks = Map<string, (on: boolean, how: "SCAN" | "MANUAL") => void>;

/**
 * One pallet to load. Every tick is a change of its own, so two people can
 * load the same truck, and a slow answer holds up only its own row.
 */
export function LoadRow({
  shipmentId,
  pallet,
  turn,
  spot,
  scanOnly,
  stays,
  refusalOf,
  ticks,
  onAsked,
}: {
  readonly shipmentId: string;
  readonly pallet: LoadPallet;
  /** When its spot comes on the way, and which it is. */
  readonly turn: ReactNode;
  readonly spot: ReactNode;
  /** A pallet is ticked by its label only. */
  readonly scanOnly: boolean;
  /** Why it cannot leave now. */
  readonly stays: string | null;
  /** Why it cannot be loaded next, such as another one on top. */
  readonly refusalOf: (pallet: LoadPallet) => string | null;
  readonly ticks: Ticks;
  /** What was asked for and is not answered yet; null once it is. */
  readonly onAsked: (palletId: string, on: boolean | null) => void;
}) {
  const t = useTranslations("StockTrade.load");
  const words = useWords();
  const palletWords = usePalletWords();
  const { errorText } = useStockTexts();
  const { warehouseId, open, tell } = useDesk();
  const point = usePoint();
  const command = useStockCommand(shipmentRefs.tick);
  const [wanted, setWanted] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const { id, code, product, pieces, onPallet, lot, part, loadedBy } = pallet;
  const loaded = pallet.loadedAt !== null;
  const { busy } = command;
  /** Whoever scans looks at the label, and not at this row. */
  const scan = useRef(false);

  const tick = (on: boolean, scanned: "SCAN" | "MANUAL") => {
    scan.current = scanned === "SCAN";
    setRefused(null);
    setWanted(on);
    command.run(
      {
        warehouseId,
        shipmentId,
        palletId: id,
        on,
        ...(on && (scanned === "SCAN" || !scanOnly) ? { scanned } : {}),
      },
      () => {},
    );
  };
  useEffect(() => {
    ticks.set(id, tick);
    return () => void ticks.delete(id);
  });
  useEffect(() => {
    onAsked(id, busy ? wanted : null);
    return () => onAsked(id, null);
  }, [id, busy, wanted, onAsked]);

  const no = command.failure?.message;
  useEffect(() => {
    if (no !== undefined && scan.current) tell({ text: no });
  }, [no, tell]);
  const failed = refused ?? no;
  const note = failed ?? stays;
  return (
    <TickRow
      before={turn}
      title={
        <>
          {spot}{" "}
          <span className="text-xs font-normal text-muted">{product.name}</span>
        </>
      }
      value={words.number(pieces)}
      facts={
        <>
          {words.line(
            code,
            lot,
            part &&
              t("part", {
                pieces: words.number(pieces),
                all: words.pieces(onPallet, product.productId),
              }),
          )}
          {loaded && loadedBy ? (
            <Person
              name={loadedBy.name}
              said={t("loadedBy", { name: loadedBy.name })}
              className="ml-1.5 size-4"
            />
          ) : null}
        </>
      }
      checked={busy ? wanted : loaded}
      onCheckedChange={(on) => {
        if (busy) return;
        const why = on
          ? scanOnly
            ? errorText("SCAN_THE_PALLET", { pallet: code })
            : refusalOf(pallet)
          : null;
        if (why) setRefused(why);
        else tick(on, "MANUAL");
      }}
      disabled={!loaded && stays !== null}
      onOpen={() => open({ at: "pallet", id })}
      openLabel={palletWords.open(code)}
      onPoint={(on) => point(on ? id : null)}
      footer={
        note ? (
          <p
            {...(failed ? { role: "alert" } : {})}
            className="text-xs leading-4 text-warning"
          >
            {note}
          </p>
        ) : null
      }
    />
  );
}
