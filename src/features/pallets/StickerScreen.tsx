"use client";

import { CircleCheck, PackagePlus, Pencil, Printer, Undo2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorNotice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { NumberBox, useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import {
  historyRefs,
  packingRefs,
  packJobRefs,
  type StickerPage,
  type StickerPallet,
} from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";
import { countsWhole } from "../../../convex/model/stock/amounts";
import { CustomerSign } from "./CustomerSign";
import { readPrintAtOnce, writePrintAtOnce } from "./printMemory";
import { Sticker } from "./Sticker";
import { StickerPrint } from "./StickerPrint";

/** A job that was finished together with its last pallet. */
export interface FinishedJob {
  readonly jobId: string;
  /** The job as finishing it left it. */
  readonly rev: number;
  /** What was ordered before. */
  readonly ordered: number;
}
interface StickerScreenProps {
  readonly warehouseId: string;
  /** One pallet, or the job's and the one with what was too many. */
  readonly palletIds: readonly string[];
  /** Full made them a moment ago, not somebody looking at them again. */
  readonly fresh?: boolean | undefined;
  readonly finished?: FinishedJob | undefined;
  /** The job is still being finished. */
  readonly busy: boolean;
  readonly problem?: string | undefined;
  readonly onNext: () => void;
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
  page: { pallets, undo },
  warehouseId,
  fresh = false,
  finished,
  busy,
  problem,
  onNext,
}: StickerScreenProps & { readonly page: StickerPage }) {
  const t = useTranslations("PalletsFloor.sticker");
  const mayPack = useCan("stock", "handleGoods");
  const history = useStockCommand(historyRefs.undo);
  const reopen = useStockCommand(packJobRefs.change);
  const [recounting, setRecounting] = useState<string | null>(null);
  const numbers = useRef<HTMLUListElement>(null);
  // Read out as it comes. A scanner's Enter must not tap a button here.
  useEffect(() => numbers.current?.focus(), []);
  const undone = pallets.every((pallet) => pallet.undone);
  const working = busy || history.busy || reopen.busy;

  // Read once: switching it on here must not print what is on the screen.
  const [atOnce] = useState(readPrintAtOnce);
  const [atOnceNow, setAtOnceNow] = useState(atOnce);
  const [tapped, setTapped] = useState({ turn: 0, printing: false });
  const [sent, setSent] = useState<string | null>(null);
  // Other pieces are another sticker, so that one has not been sent.
  const what = pallets.map((p) => `${p.id}:${p.pieces}`).join();
  const isSent = sent === what;
  const printing =
    !undone &&
    (tapped.printing ||
      (fresh && atOnce && !isSent && !working && recounting === null));
  const print = () =>
    setTapped(({ turn }) => ({ turn: turn + 1, printing: true }));
  const { organization } = useWorkspace();
  const single = pallets.length === 1 ? pallets[0] : undefined;
  const customer = pallets[0]?.job?.customer;

  /** The newest change first, and then the job is open for more again. */
  const takeBack = ([historyId, ...rest]: readonly string[]) => {
    if (historyId !== undefined)
      history.run({ warehouseId, historyId }, () => takeBack(rest));
    else if (finished) reopen.run({ warehouseId, ...finished }, () => {});
  };
  return (
    <>
      <p className="text-center text-sm text-muted">
        {t(undone ? "throwAway" : "write")}
      </p>
      <ul
        ref={numbers}
        tabIndex={-1}
        aria-label={t("numbers")}
        className="grid gap-4 py-2 outline-none"
      >
        {pallets.map((pallet) => (
          <li key={pallet.id} className="grid justify-items-center gap-1">
            <p
              className={cn(
                "text-[clamp(3rem,16vw,5.5rem)] leading-none font-bold tracking-tight whitespace-nowrap tabular-nums",
                pallet.undone ? "text-muted line-through" : "text-text",
              )}
            >
              {pallet.code}
            </p>
            {recounting === pallet.id ? (
              <Recount
                warehouseId={warehouseId}
                pallet={pallet}
                onDone={() => setRecounting(null)}
              />
            ) : (
              <Amount
                pallet={pallet}
                {...(mayPack && pallet.open && !working
                  ? { onRecount: () => setRecounting(pallet.id) }
                  : {})}
              />
            )}
          </li>
        ))}
      </ul>
      {undone ? null : (
        <p className="flex items-center justify-center gap-2 py-2 text-center text-sm">
          {customer && customer.colour !== null ? (
            <>
              {t("stickDot")}
              <CustomerSign customer={customer} size={28} />
            </>
          ) : (
            t("stick")
          )}
        </p>
      )}
      {single && !undone && recounting === null ? (
        // What will come out, small. The words on it are for paper.
        <div aria-hidden="true" className="flex justify-center">
          <div className="[zoom:0.36] border border-border">
            <Sticker pallet={single} timeZone={organization?.timezone} />
          </div>
        </div>
      ) : null}
      {undone ? null : (
        <CheckboxField
          className="justify-center text-muted"
          label={t("atOnce")}
          checked={atOnceNow}
          onChange={(event) => {
            writePrintAtOnce(event.target.checked);
            setAtOnceNow(event.target.checked);
          }}
        />
      )}
      {printing ? (
        <StickerPrint
          key={tapped.turn}
          pallets={pallets}
          onDone={() => {
            setSent(what);
            setTapped(({ turn }) => ({ turn, printing: false }));
          }}
        />
      ) : null}
      {finished && !undone ? (
        <p className="flex items-center justify-center gap-1 text-sm font-medium text-success">
          <CircleCheck aria-hidden="true" className="size-4" />
          {t("jobDone")}
        </p>
      ) : null}
      <StickyActionBar placement="responsive">
        <ErrorNotice
          message={
            problem ??
            history.failure?.message ??
            reopen.failure?.message ??
            null
          }
        />
        <p
          role="status"
          className="text-center text-sm font-medium text-success empty:hidden"
        >
          {isSent && !undone ? t("sent") : null}
        </p>
        <div className="grid gap-2">
          {/* One big thing to do: print, and once it is sent, the next one. */}
          {isSent || undone ? (
            <Button
              key="next"
              className="h-14 text-lg"
              disabled={working || recounting !== null}
              onClick={onNext}
            >
              {t("next")}
            </Button>
          ) : (
            <Button
              key="print"
              className="h-14 text-lg"
              disabled={recounting !== null}
              onClick={print}
            >
              <Printer aria-hidden="true" />
              {t("print")}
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
                {t("undo")}
              </Button>
            ) : (
              <span />
            )}
            {undone ? null : isSent ? (
              <Button
                variant="ghost"
                disabled={recounting !== null}
                onClick={print}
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
                {t("next")}
              </Button>
            )}
          </div>
        </div>
      </StickyActionBar>
    </>
  );
}

/** What is on it, whose it is, and "Not full" while it can still be set. */
function Amount({
  pallet: { pieces, product, job, code, undone },
  onRecount,
}: {
  readonly pallet: StickerPallet;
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
        <span className="text-sm font-normal text-muted">{product.unit}</span>
      </p>
      <p className="text-sm text-muted">
        {job ? t("no", { no: job.no }) : t("spare")}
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
  pallet: { id, rev, pieces: was, product },
  onDone,
}: {
  readonly warehouseId: string;
  readonly pallet: StickerPallet;
  readonly onDone: () => void;
}) {
  const t = useTranslations("PalletsFloor.sticker");
  const change = useStockCommand(packingRefs.change);
  const [pieces, setPieces] = useState<number | null>(was);
  // The pallet as it was when somebody started to set it.
  const [seen] = useState(rev);
  const whole = countsWhole(product.unit);
  const more =
    change.failure?.code === "MORE_THAN_ORDERED"
      ? Number(change.failure.values?.more)
      : undefined;
  return (
    <div className="grid w-full justify-items-center gap-2">
      <NumberBox
        big
        steps
        className="w-full max-w-72"
        label={t("pieces")}
        unit={product.unit}
        whole={whole}
        min={whole ? 1 : 0.001}
        value={pieces}
        disabled={change.busy}
        onChange={(next) => {
          change.clear();
          setPieces(next);
        }}
      />
      <ErrorNotice message={change.failure?.message ?? null} />
      <div className="flex gap-2">
        <Button variant="ghost" disabled={change.busy} onClick={onDone}>
          {t("back")}
        </Button>
        <Button
          pending={change.busy}
          disabled={!pieces || pieces === was}
          onClick={() => {
            if (pieces)
              change.run(
                {
                  warehouseId,
                  palletId: id,
                  rev: seen,
                  pieces,
                  ...(more === undefined ? {} : { over: more }),
                },
                onDone,
              );
          }}
        >
          {more === undefined
            ? t("save")
            : t("sendAll", { pieces: pieces ?? 0 })}
        </Button>
      </div>
    </div>
  );
}
