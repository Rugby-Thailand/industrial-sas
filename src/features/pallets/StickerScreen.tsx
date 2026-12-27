"use client";

import { CircleCheck, PackagePlus, Pencil, Printer, Undo2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorNotice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { NumberBox, useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useQuery } from "@/lib/convex/react";
import {
  historyRefs,
  packingRefs,
  type StickerPage,
  type StickerPallet,
} from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";
import { countsWhole } from "../../../convex/model/stock/amounts";
import { packedOf, toMakeOf } from "../../../convex/model/stock/packJobs";
import { roundPieces } from "../../../convex/model/stock/shipping";
import { CustomerSign } from "./CustomerSign";
import { readPrintAtOnce } from "./printMemory";
import { OtherPrinters } from "./OtherPrinters";
import { MoreJobs, SharedCount, useSharedCount } from "./SharedPallet";
import { StationSaid } from "./StationSaid";
import { MM, RING, Sticker } from "./Sticker";
import { StickerPrint } from "./StickerPrint";
import { useStationPrint } from "./useStationPrint";

interface StickerScreenProps {
  readonly warehouseId: string;
  /** One pallet, or the job's and the one with what was too many. */
  readonly palletIds: readonly string[];
  /** Full made them a moment ago, not somebody looking at them again. */
  readonly fresh?: boolean | undefined;
  /** It cannot be left yet. */
  readonly busy: boolean;
  readonly onNext: () => void;
  readonly nextLabel?: string;
  /** What made this sticker new was one change to the pallet, at a machine. */
  readonly change?: {
    readonly historyId: string;
    readonly onUndone: () => void;
  };
}

/**
 * After Full: the number of the pallet, to write on the film, and its sticker
 * to print.
 */
export function StickerScreen(props: StickerScreenProps) {
  const t = useTranslations("PalletsFloor.sticker");
  const { warehouseId, palletIds } = props;
  const answer = useQuery(packingRefs.stickers, {
    warehouseId,
    palletIds,
  });
  return (
    <DataGate outcome={answer}>
      {(page) =>
        page ? (
          <Stickers page={page} {...props} />
        ) : (
          <EmptyState title={t("gone")} />
        )
      }
    </DataGate>
  );
}

function Stickers({
  page: { pallets, undo: madeBy, together, sticker },
  nextLabel,
  change,
  warehouseId,
  fresh = false,
  busy,
  onNext,
}: StickerScreenProps & { readonly page: StickerPage }) {
  const t = useTranslations("PalletsFloor.sticker");
  // What was set here after a machine, the newest first.
  const [after, setAfter] = useState<readonly string[]>([]);
  // Full's own changes, or else what was done since the machine.
  const undo = change
    ? { ids: [...after, change.historyId], endedJob: null }
    : madeBy;
  const mayPack = useCan("stock", "handleGoods");
  const history = useStockCommand(historyRefs.undo);
  const [recounting, setRecounting] = useState<string | null>(null);
  const recount = useWorkflowStep(
    "recount",
    "pallet-recount",
    recounting !== null,
    () => setRecounting(null),
    // It is open on top of this page, so Back closes it first.
    { priority: 1 },
  );
  const numbers = useRef<HTMLUListElement>(null);
  // Read out as it comes. A scanner's Enter must not tap a button here.
  useEffect(() => numbers.current?.focus(), []);
  const undone = pallets.every((pallet) => pallet.undone);
  const both = pallets.length + together.length > 1;
  const jobDone = pallets.some(({ job }) => job && toMakeOf(job) === 0);
  const working = busy || history.busy;

  // Read once: it is switched on the packing page, before Full.
  const [atOnce] = useState(readPrintAtOnce);
  const atBay = useStationPrint(warehouseId, pallets, fresh);
  const { station } = atBay;
  const [tapped, setTapped] = useState({ turn: 0, printing: false });
  const [sent, setSent] = useState<string | null>(null);
  // What somebody stopped, so it does not print by itself after all.
  const [stopped, setStopped] = useState<string | null>(null);
  const what = paperOf(pallets);
  const isSent = sent === what;
  const printing =
    !undone &&
    recounting === null &&
    (tapped.printing ||
      // Not before it is known whether a station prints it.
      (fresh &&
        atOnce &&
        atBay.loaded &&
        !station &&
        !isSent &&
        stopped !== what &&
        !working));
  // At a station it is enough that it was asked for.
  const off = isSent || (station !== null && atBay.covered);
  const print = () =>
    setTapped(({ turn }) => ({ turn: turn + 1, printing: true }));
  /** A sticker that still waits for its letters is not printed. */
  const stop = () => {
    setStopped(what);
    setTapped(({ turn }) => ({ turn, printing: false }));
  };
  const [byHand, setByHand] = useState(false);
  const writing = useWorkflowStep(
    "byHand",
    "pallet-by-hand",
    byHand,
    () => setByHand(false),
    { priority: 1 },
  );
  const { organization } = useWorkspace();
  const single =
    pallets.length + together.length === 1 ? pallets[0] : undefined;
  const customer = pallets[0]?.job?.customer;
  const dot =
    customer && customer.colour !== null && customer.company ? customer : null;

  /** The newest change first. */
  const takeBack = ([historyId, ...rest]: readonly string[]) => {
    stop();
    if (historyId === undefined) return;
    history.run({ warehouseId, historyId }, () => {
      setAfter((ids) => ids.filter((id) => id !== historyId));
      if (rest.length) takeBack(rest);
      else if (change) history.complete(change.onUndone);
    });
  };
  const next = (
    <Button
      key="next"
      className="h-14 text-lg"
      disabled={working || recounting !== null}
      onClick={onNext}
    >
      {nextLabel ?? t("next")}
    </Button>
  );
  const numberList = (
    <ul
      ref={numbers}
      tabIndex={-1}
      aria-label={t("numbers")}
      className="grid gap-3 py-1 outline-none"
    >
      {pallets.map((pallet) => (
        <li key={pallet.id} className="grid justify-items-center gap-1">
          <Code {...pallet} />
          {recounting === pallet.id ? (
            <Recount
              warehouseId={warehouseId}
              pallet={pallet}
              endedJob={undo?.endedJob ?? null}
              onSaved={(id) => setAfter((ids) => [id, ...ids])}
              onBack={recount.back}
            />
          ) : (
            <Amount
              {...pallet}
              unit={pallet.product.unit}
              no={pallet.job?.no}
              more={pallet.shares.length - 1}
              // One number at a time, or the other one would be lost.
              {...(mayPack &&
              pallet.open &&
              !working &&
              !byHand &&
              recounting === null
                ? {
                    onRecount: () => {
                      stop();
                      setRecounting(pallet.id);
                      recount.enter();
                    },
                  }
                : {})}
            />
          )}
        </li>
      ))}
      {together.map((pallet) => (
        <li key={pallet.id} className="grid justify-items-center gap-1">
          <Code {...pallet} />
          <Amount {...pallet} unit={pallets[0]?.product.unit} />
        </li>
      ))}
    </ul>
  );
  // The way out when the printer is empty.
  if (byHand && !undone)
    return (
      <>
        <p className="text-center text-base font-medium">{t("write")}</p>
        {numberList}
        <OtherPrinters
          bays={atBay.bays}
          not={atBay.job?.bay ?? station?.id}
          disabled={atBay.busy}
          onBay={(bay) => {
            atBay.send(bay);
            writing.back();
          }}
          onHere={
            station
              ? () =>
                  atBay.here(() => {
                    print();
                    writing.back();
                  })
              : undefined
          }
        />
        <StickyActionBar placement="responsive">
          <div className="grid gap-2">
            {next}
            <Button variant="ghost" onClick={writing.back}>
              {t("back")}
            </Button>
          </div>
        </StickyActionBar>
      </>
    );
  return (
    <>
      {undone ? (
        <p className="text-center text-sm text-muted">
          {t(both ? "throwBoth" : "throwAway")}
        </p>
      ) : null}
      {numberList}
      {undone || recounting !== null ? null : (
        <div className="grid justify-items-center gap-1">
          {single && !atBay.stuck ? (
            // What will come out, small. The words on it are for paper. While
            // no station takes it, the ways on need the room on a phone.
            <div data-preview="" aria-hidden="true" className="[zoom:0.33]">
              <div className="border-2 border-border">
                <Sticker
                  pallet={single}
                  style={sticker}
                  timeZone={organization?.timezone}
                  dot={
                    dot ? (
                      <CustomerSign customer={dot} size={MM * RING} />
                    ) : null
                  }
                />
              </div>
            </div>
          ) : null}
          {sticker.copies > 1 ? (
            <p className="text-sm text-muted">
              {t("copies", { copies: sticker.copies })}
            </p>
          ) : null}
          {dot && sticker.colour === "hand" ? (
            <p className="flex items-center gap-2 text-center text-sm">
              {t("stickDot")}
              <CustomerSign customer={dot} size={24} />
            </p>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            className="text-muted"
            onClick={() => {
              stop();
              setByHand(true);
              writing.enter();
            }}
          >
            {t("printerEmpty")}
          </Button>
        </div>
      )}
      {printing ? (
        <StickerPrint
          key={tapped.turn}
          pallets={pallets}
          style={sticker}
          onDone={(paper) => {
            setSent(paperOf(paper));
            setTapped(({ turn }) => ({ turn, printing: false }));
          }}
        />
      ) : null}
      {jobDone && !undone ? (
        <p className="flex items-center justify-center gap-1 text-sm font-medium text-success">
          <CircleCheck aria-hidden="true" className="size-4" />
          {t("jobDone")}
        </p>
      ) : null}
      {undone || recounting !== null ? null : (
        <StationSaid print={atBay} onHere={print} />
      )}
      <StickyActionBar placement="responsive">
        <ErrorNotice message={history.failure?.message ?? null} />
        <p
          role="status"
          className="text-center text-sm font-medium text-success empty:hidden"
        >
          {isSent && !undone ? t("sent") : null}
        </p>
        <div className="grid gap-2">
          {/* One big thing to do: print, and once it is sent, the next one. */}
          {off || undone ? (
            next
          ) : (
            <Button
              key="print"
              className="h-14 text-lg"
              disabled={recounting !== null || atBay.busy}
              onClick={station ? () => atBay.send(station.id) : print}
            >
              <Printer aria-hidden="true" />
              {station ? t("printAt", { bay: station.name }) : t("print")}
            </Button>
          )}
          <div className="flex justify-between gap-2 empty:hidden">
            {mayPack && undo && recounting === null ? (
              <Button
                variant="ghost"
                pending={working}
                onClick={() => takeBack(undo.ids)}
              >
                <Undo2 aria-hidden="true" />
                {t(both ? "undoBoth" : "undo")}
              </Button>
            ) : (
              <span />
            )}
            {undone ? null : off ? (
              <Button
                variant="ghost"
                disabled={recounting !== null || atBay.busy}
                // What was printed on this device is printed on it again.
                onClick={
                  station && !isSent ? () => atBay.send(station.id) : print
                }
              >
                <Printer aria-hidden="true" />
                {t("again")}
              </Button>
            ) : (
              <Button
                variant="ghost"
                disabled={working || recounting !== null}
                onClick={onNext}
              >
                <PackagePlus aria-hidden="true" />
                {nextLabel ?? t("next")}
              </Button>
            )}
          </div>
        </div>
      </StickyActionBar>
    </>
  );
}

/** What of these pallets stands on paper: a change to it is a new sticker. */
const paperOf = (pallets: readonly StickerPallet[]) =>
  pallets
    .map(({ id, pieces, job, shares, next }) =>
      [id, pieces, job?.id, job?.deliveryOn, shares.length, next].join(":"),
    )
    .join();

function Code({
  code,
  undone,
}: {
  readonly code: string;
  readonly undone: boolean;
}) {
  return (
    <p
      className={cn(
        "text-[clamp(3rem,16vw,5.5rem)] leading-none font-bold tracking-tight whitespace-nowrap tabular-nums",
        undone ? "text-muted line-through" : "text-text",
      )}
    >
      {code}
    </p>
  );
}

/** What is on it, whose it is, and "Not full" while it can still be set. */
function Amount({
  pieces,
  unit,
  no,
  more = 0,
  code,
  undone,
  onRecount,
}: {
  readonly pieces: number;
  readonly unit: string | undefined;
  /** Which pallet of its job. */
  readonly no?: number | null | undefined;
  /** So many other jobs share it. */
  readonly more?: number;
  readonly code: string;
  readonly undone: boolean;
  readonly onRecount?: () => void;
}) {
  const t = useTranslations("PalletsFloor.sticker");
  const format = useFormatter();
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3">
      <p
        className={cn(
          "text-2xl font-semibold tabular-nums",
          undone && "text-muted",
        )}
      >
        {format.number(pieces)}{" "}
        <span className="text-sm font-normal text-muted">{unit}</span>
      </p>
      <p className="text-sm text-muted">
        {no ? t("no", { no }) : t("spare")}
        <MoreJobs count={more} />
      </p>
      {onRecount ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("notFullOf", { pallet: code })}
          onClick={onRecount}
        >
          <Pencil aria-hidden="true" />
          {t("notFull")}
        </Button>
      ) : null}
    </div>
  );
}

/** Other pieces on the same number, and the sticker is the same one. */
function Recount({
  warehouseId,
  pallet,
  endedJob,
  onSaved,
  onBack,
}: {
  readonly warehouseId: string;
  readonly pallet: StickerPallet;
  /** The job that was done with it, and stays done with fewer pieces on it. */
  readonly endedJob: string | null;
  /** With the change in the book, for Undo. */
  readonly onSaved: (historyId: string) => void;
  readonly onBack: () => void;
}) {
  const t = useTranslations("PalletsFloor.sticker");
  const change = useStockCommand(packingRefs.change);
  // The pallet and its jobs as they were when somebody started to set it.
  const [{ id, rev, pieces: was, product, job, shares }] = useState(pallet);
  const [all, setAll] = useState<number | null>(was);
  // Of a pallet that jobs share, whoever packs it says how many of each.
  const count = useSharedCount(shares);
  const pieces = count.shared ? count.total : all;
  const changed = count.shared ? count.changed : all !== was;
  const draft = useNavigationDraft({
    dirty: changed,
    pending: false,
    discard: () => {
      setAll(was);
      count.reset();
    },
  });
  const whole = countsWhole(product.unit);
  const ready = pieces && changed && count.fits;
  const more =
    change.failure?.code === "MORE_THAN_ORDERED"
      ? Number(change.failure.values?.more)
      : undefined;
  const save = () => {
    if (!pieces) return;
    // The first of its jobs is the one that was packed, and that can be done.
    const [had, now] = count.shared
      ? [shares[0]!.pieces, count.rows[0]!.pieces ?? 0]
      : [was, pieces];
    const last =
      job && job.id === endedJob && toMakeOf(job) === 0 && now < had
        ? {
            packed: roundPieces(packedOf(job) - had + now),
            ordered: job.ordered,
          }
        : undefined;
    change.run(
      {
        warehouseId,
        palletId: id,
        rev,
        pieces,
        ...count.args,
        ...(more === undefined ? {} : { over: more }),
        ...(last ? { last } : {}),
      },
      ({ historyId }) => {
        onSaved(historyId!);
        // It is saved now, so nobody is asked whether to throw it away.
        draft.settle();
        change.complete(onBack);
      },
    );
  };
  return (
    <div className="grid w-full justify-items-center gap-2">
      {count.shared ? (
        <SharedCount
          count={count}
          label={t("pieces")}
          unit={product.unit}
          disabled={change.busy}
          onChange={change.clear}
        />
      ) : (
        <NumberBox
          big
          steps
          className="w-full max-w-72"
          label={t("pieces")}
          unit={product.unit}
          whole={whole}
          min={whole ? 1 : 0.001}
          value={all}
          disabled={change.busy}
          onChange={(next) => {
            change.clear();
            setAll(next);
          }}
        />
      )}
      <ErrorNotice message={change.failure?.message ?? null} />
      <div className="flex gap-2">
        <Button variant="ghost" disabled={change.busy} onClick={onBack}>
          {t("back")}
        </Button>
        <Button pending={change.busy} disabled={!ready} onClick={save}>
          {more === undefined
            ? t("save")
            : t("sendAll", { pieces: pieces ?? 0 })}
        </Button>
      </div>
    </div>
  );
}
