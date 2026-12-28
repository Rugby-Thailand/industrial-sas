"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { moveRefs, palletRefs } from "@/lib/convex/stockApi";
import {
  type ScanAnswer,
  ScanField,
  useStockTexts,
} from "@/features/storageKit";
import type { PlaceState } from "../../../../convex/model/stock/board";
import { blockedBy } from "../../../../convex/model/stock/leave";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import type { MapLayer } from "../desk/mapLayers";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { hitOf, isPrinted } from "../desk/search";
import { Group } from "../parts/Group";
import { PalletRow } from "../parts/PalletRow";
import { NothingHere } from "./NothingHere";
import { CountFirst } from "../parts/CountFirst";
import { inParts } from "../parts/inParts";
import { useCountFirst, useUncounted } from "../parts/useCountFirst";
import { Hint, MainButton, TaskState, useSaid } from "../parts/TaskParts";
import { useFirst } from "../parts/useHeld";
import { useHeldDesk, useParts } from "../parts/useParts";
import type { Scanned } from "./usePlaceChoice";

/**
 * Pallets a spot is kept for stand there now. Reading the label of the spot
 * is enough; whoever carried only some of them reads those.
 */
export function PlacePage({ id }: { readonly id?: string | undefined }) {
  const { board } = useDesk();
  const state = id === undefined ? undefined : board.stock.byId.get(id);
  return state ? <Confirm state={state} /> : <Nothing />;
}

function Nothing({ state }: { readonly state?: PlaceState }) {
  const t = useTranslations("StockPlacing.place");
  const { open } = useDesk();
  return (
    <PanelPage
      title={state ? t("title", { spot: state.place.code }) : t("titleNone")}
      parent={HOME}
    >
      <NothingHere
        title={t("nothing")}
        body={t("nothingHint")}
        {...(state
          ? {
              action: {
                label: t("fill"),
                onClick: () =>
                  open({ at: "fill", id: state.place.id }, { replace: true }),
              },
            }
          : {})}
      />
    </PanelPage>
  );
}

function Confirm({ state: live }: { readonly state: PlaceState }) {
  const t = useTranslations("StockPlacing.place");
  const { eventText, errorText } = useStockTexts();
  const { building, warehouseId, open, back, setPicked } = useDesk();
  const kept = useParts(palletRefs.confirm);
  const moves = useParts(moveRefs.arrive);
  const busy = kept.busy || moves.busy;
  const { board, picked } = useHeldDesk(busy);
  const state = board.stock.byId.get(live.place.id) ?? live;
  const { place } = state;
  const said = useSaid();
  const seats = useMemo(
    () => state.seats.filter((seat) => seat.state !== "stored"),
    [state],
  );
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);
  /** Pallets whose own label was read. */
  const [read, setRead] = useState<ReadonlyMap<string, Scanned>>(new Map());
  /** A label read outside the field that does not belong here. */
  const [heard, setHeard] = useState<string | null>(null);
  // Ticked when the page opens. A pallet that is planned to come here later,
  // or one that was not asked about, waits for somebody to tick it.
  const some = seats.filter(({ pallet }) => picked.has(pallet.id));
  const first = useFirst(
    seats.length
      ? new Set<string>((some.length ? some : seats).map((s) => s.pallet.id))
      : null,
  );
  const ticked = seats.filter(({ pallet }) =>
    (chosen ?? first)?.has(pallet.id),
  );
  const scan = board.rules.flow.label === "must";
  const verified: Scanned | undefined =
    ticked.length && ticked.every(({ pallet }) => read.has(pallet.id))
      ? ticked.some(({ pallet }) => read.get(pallet.id) === "MANUAL")
        ? "MANUAL"
        : "SCAN"
      : undefined;

  const sources = useMemo(
    () =>
      seats.flatMap(({ pallet, state: how }) => {
        const from = board.stock.pallets.get(pallet.id)?.at;
        return how === "target" && from ? [from] : [];
      }),
    [seats, board.stock.pallets],
  );
  const onTop = blockedBy(
    new Set(sources),
    new Set(ticked.map(({ pallet }) => pallet.id)),
  );
  const counted = [state, ...sources].find((one) => one.counting)?.place.code;
  const obstacle = onTop
    ? errorText("ON_TOP", { pallet: onTop.pallet.code, top: onTop.top.code })
    : counted === undefined
      ? null
      : errorText("PLACE_BEING_COUNTED", { place: counted });
  const stopped = obstacle !== null || !ticked.length;
  const count = useCountFirst();
  // One pallet that has to be counted is finished on its own storing page.
  const only =
    ticked.length === 1 && ticked[0]!.state === "reserved"
      ? ticked[0]!.pallet.id
      : undefined;
  const leadsOn = useUncounted(only) ? only : undefined;

  function finish(scanned: Scanned | undefined) {
    if (busy || stopped) return;
    if (leadsOn !== undefined) return count.open(leadsOn, place.id);
    if (scan && !scanned) return;
    kept.clear();
    moves.clear();
    const idsOf = (how: "reserved" | "target") =>
      ticked
        .filter((seat) => seat.state === how)
        .map(({ pallet }) => pallet.id);
    const partsOf = (ids: readonly string[]) =>
      inParts(ids).map((palletIds) => ({
        ids: palletIds,
        content: {
          warehouseId,
          buildingId: building.id,
          palletIds,
          ...(scanned ? { scanned } : {}),
        },
      }));
    const waiting = partsOf(idsOf("reserved"));
    const coming = partsOf(idsOf("target"));
    const text = eventText({
      key: "pallets.placed",
      values: {
        ...said(ticked.map(({ pallet }) => pallet)),
        places: 1,
        place: place.code,
      },
    });
    /** Both changes knew the pallets that were ticked at the start. */
    const leave = () => {
      const done = new Set<string>(ticked.map(({ pallet }) => pallet.id));
      setPicked(new Set([...picked].filter((one) => !done.has(one))));
      back();
    };
    if (!coming.length) kept.run(waiting, text);
    else if (!waiting.length) moves.run(coming, text);
    else
      kept.run(waiting, t("next"), {
        stay: true,
        then: () => moves.run(coming, text, { then: leave }),
      });
  }

  const readCode = (raw: string): ScanAnswer => {
    const hit = hitOf(board.stock, raw);
    const how: Scanned = isPrinted(raw) ? "SCAN" : "MANUAL";
    if (!hit)
      return { text: t("unknown", { code: raw.trim() }), refused: true };
    if (hit.kind === "place") {
      if (hit.state.place.id !== place.id)
        return {
          text: t("wrongSpot", {
            other: hit.state.place.code,
            spot: place.code,
          }),
          refused: true,
        };
      // It says so, or whoever scanned walks off with the job still open.
      if (stopped) return { text: obstacle ?? t("tick"), refused: true };
      finish(how);
      return { text: t("scanned", { spot: place.code }) };
    }
    const seat = seats.find(({ pallet }) => pallet.id === hit.id);
    if (!seat)
      return {
        text: t("wrongPallet", {
          pallet: board.stock.pallets.get(hit.id)?.pallet.code ?? raw.trim(),
          spot: place.code,
        }),
        refused: true,
      };
    // The first pallet that is read starts a list of its own.
    setChosen(new Set([...(read.size ? (chosen ?? []) : []), seat.pallet.id]));
    setRead(new Map(read).set(seat.pallet.id, how));
    return { text: t("scanned", { spot: seat.pallet.code }) };
  };

  const drawn = useMemo(
    (): MapLayer => ({
      selected: [place.code],
      arrows: [...new Set(sources)].map((from) => ({
        from: from.place.code,
        to: place.code,
        kind: "underway",
      })),
    }),
    [place.code, sources],
  );
  useMapLayer(drawn);
  // Reads with the ticks of the moment, without drawing the map again.
  const listen = useRef(readCode);
  useEffect(() => {
    listen.current = readCode;
  });
  const heardLayer = useMemo(
    (): MapLayer => ({
      onCode(raw) {
        const answer = listen.current(raw);
        setHeard(answer.refused ? answer.text : null);
        return true;
      },
    }),
    [],
  );
  useMapLayer(heardLayer);

  if (!seats.length) return <Nothing state={state} />;
  const toOther = () => {
    setPicked(new Set(ticked.map(({ pallet }) => pallet.id)));
    open({
      at: ticked.some((seat) => seat.state === "reserved") ? "put" : "move",
    });
  };
  return (
    <PanelPage
      title={t("title", { spot: place.code })}
      parent={{ at: "spot", id: place.id }}
      onSubmit={() => finish(verified)}
      foot={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={busy || !ticked.length}
            onClick={toOther}
          >
            {t("elsewhere")}
          </Button>
          <MainButton
            busy={busy}
            disabled={stopped || (scan && !verified && leadsOn === undefined)}
          >
            {t("done", { count: ticked.length })}
          </MainButton>
        </>
      }
    >
      <ScanField
        label={t("scan", { spot: place.code })}
        hint={t("scanHint")}
        keepOpen
        onCode={readCode}
      />
      {scan && !verified ? (
        <p className="text-sm font-medium">
          {t("scanFirst", { spot: place.code })}
        </p>
      ) : null}
      {heard ? <Hint text={heard} /> : null}
      {obstacle ? <Hint text={obstacle} /> : null}
      <Group
        title={t("pallets")}
        items={seats}
        keyOf={({ pallet }) => pallet.id}
        first={20}
      >
        {({ pallet, state: how }) => (
          <PalletRow
            pallet={pallet}
            product
            place={how === "target"}
            checked={ticked.some((seat) => seat.pallet.id === pallet.id)}
            onCheckedChange={(on) => {
              const next = new Set(
                ticked.map((seat) => seat.pallet.id as string),
              );
              if (on) next.add(pallet.id);
              else next.delete(pallet.id);
              setChosen(next);
            }}
          />
        )}
      </Group>
      {ticked.length ? null : <p className="text-sm text-muted">{t("tick")}</p>}
      <TaskState task={moves.busy || moves.failure ? moves : kept} />
      <CountFirst
        task={kept}
        pallets={ticked.map(({ pallet }) => pallet)}
        onCount={(id) => count.open(id, place.id)}
        onWithout={(id) => {
          kept.clear();
          setChosen(
            new Set(
              ticked.flatMap(({ pallet }) =>
                pallet.id === id ? [] : [pallet.id],
              ),
            ),
          );
        }}
      />
    </PanelPage>
  );
}
