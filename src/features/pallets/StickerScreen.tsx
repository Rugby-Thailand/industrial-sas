"use client";

import { CircleCheck, Pencil, Undo2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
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

interface StickerScreenProps {
  readonly warehouseId: string;
  /** One pallet, or the job's and the one with what was too many. */
  readonly palletIds: readonly string[];
  /** It cannot be left yet. */
  readonly busy: boolean;
  readonly onNext: () => void;
}

/**
 * After Full: the number of the pallet, to write on the film. The sticker is
 * drawn and printed from here (step 4): `packingRefs.stickers` already
 * answers everything that stands on it.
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
  page: { pallets, undo, together },
  warehouseId,
  busy,
  onNext,
}: StickerScreenProps & { readonly page: StickerPage }) {
  const t = useTranslations("PalletsFloor.sticker");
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

  /** The newest change first. */
  const takeBack = ([historyId, ...rest]: readonly string[]) => {
    if (historyId !== undefined)
      history.run({ warehouseId, historyId }, () => takeBack(rest));
  };
  return (
    <>
      <p className="text-center text-sm text-muted">
        {t(!undone ? "write" : both ? "throwBoth" : "throwAway")}
      </p>
      <ul
        ref={numbers}
        tabIndex={-1}
        aria-label={t("numbers")}
        className="grid gap-6 py-4 outline-none"
      >
        {pallets.map((pallet) => (
          <li key={pallet.id} className="grid justify-items-center gap-1">
            <Code {...pallet} />
            {recounting === pallet.id ? (
              <Recount
                warehouseId={warehouseId}
                pallet={pallet}
                lastOfJob={undo?.endedJob ?? false}
                onBack={recount.back}
              />
            ) : (
              <Amount
                {...pallet}
                unit={pallet.product.unit}
                no={pallet.job?.no}
                // One number at a time, or the other one would be lost.
                {...(mayPack && pallet.open && !working && recounting === null
                  ? {
                      onRecount: () => {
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
      {jobDone && !undone ? (
        <p className="flex items-center justify-center gap-1 text-sm font-medium text-success">
          <CircleCheck aria-hidden="true" className="size-4" />
          {t("jobDone")}
        </p>
      ) : null}
      <StickyActionBar placement="responsive">
        <ErrorNotice message={history.failure?.message ?? null} />
        <div className="grid gap-2">
          {mayPack && undo && recounting === null ? (
            <Button
              variant="ghost"
              pending={working}
              onClick={() => takeBack(undo.ids)}
            >
              <Undo2 aria-hidden="true" />
              {t(both ? "undoBoth" : "undo")}
            </Button>
          ) : null}
          <Button
            className="h-14 text-lg"
            disabled={working || recounting !== null}
            onClick={onNext}
          >
            {t("next")}
          </Button>
        </div>
      </StickyActionBar>
    </>
  );
}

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
  code,
  undone,
  onRecount,
}: {
  readonly pieces: number;
  readonly unit: string | undefined;
  /** Which pallet of its job. */
  readonly no?: number | null | undefined;
  readonly code: string;
  readonly undone: boolean;
  readonly onRecount?: () => void;
}) {
  const t = useTranslations("PalletsFloor.sticker");
  const format = useFormatter();
  return (
    <>
      <p
        className={cn(
          "text-2xl font-semibold tabular-nums",
          undone && "text-muted",
        )}
      >
        {format.number(pieces)}{" "}
        <span className="text-sm font-normal text-muted">{unit}</span>
      </p>
      <p className="text-sm text-muted">{no ? t("no", { no }) : t("spare")}</p>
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
    </>
  );
}

/** Other pieces on the same number, and the sticker is the same one. */
function Recount({
  warehouseId,
  pallet,
  lastOfJob,
  onBack,
}: {
  readonly warehouseId: string;
  readonly pallet: StickerPallet;
  /** The job was done with it, and stays done with fewer pieces on it. */
  readonly lastOfJob: boolean;
  readonly onBack: () => void;
}) {
  const t = useTranslations("PalletsFloor.sticker");
  const change = useStockCommand(packingRefs.change);
  // The pallet and its job as they were when somebody started to set it.
  const [{ id, rev, pieces: was, product, job }] = useState(pallet);
  const [pieces, setPieces] = useState<number | null>(was);
  const draft = useNavigationDraft({
    dirty: pieces !== was,
    pending: false,
    discard: () => setPieces(was),
  });
  const whole = countsWhole(product.unit);
  const more =
    change.failure?.code === "MORE_THAN_ORDERED"
      ? Number(change.failure.values?.more)
      : undefined;
  const save = () => {
    if (!pieces) return;
    const last =
      lastOfJob && job && toMakeOf(job) === 0 && pieces < was
        ? {
            packed: roundPieces(packedOf(job) - was + pieces),
            ordered: job.ordered,
          }
        : undefined;
    change.run(
      {
        warehouseId,
        palletId: id,
        rev,
        pieces,
        ...(more === undefined ? {} : { over: more }),
        ...(last ? { last } : {}),
      },
      () => {
        // It is saved now, so nobody is asked whether to throw it away.
        draft.settle();
        change.complete(onBack);
      },
    );
  };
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
        <Button variant="ghost" disabled={change.busy} onClick={onBack}>
          {t("back")}
        </Button>
        <Button
          pending={change.busy}
          disabled={!pieces || pieces === was}
          onClick={save}
        >
          {more === undefined
            ? t("save")
            : t("sendAll", { pieces: pieces ?? 0 })}
        </Button>
      </div>
    </div>
  );
}
