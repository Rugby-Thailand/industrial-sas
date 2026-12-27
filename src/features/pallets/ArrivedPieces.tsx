"use client";

import { Undo2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { NumberBox, useStockTexts } from "@/features/storageKit";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import type { ArrivalPallet } from "@/lib/convex/stockApi";
import { countsWhole } from "../../../convex/model/stock/amounts";
import { RETURN_REASONS } from "../../../convex/model/stock/reasons";
import { roundPieces } from "../../../convex/model/stock/shipping";
import { PackHeader } from "./PackHeader";
import { PalletPicture } from "./PalletPicture";
import { SharedCount, useSharedCount } from "./SharedPallet";

/** The steps of this page, and the unsaved numbers they are allowed to keep. */
export const ARRIVAL_SCOPE = "truck-arrival";

/** What is said of a pallet that did not arrive as it left. */
export interface NotAll {
  readonly palletId: string;
  readonly arrived: number;
  /** Of each job, when several share the pallet. */
  readonly jobs?: readonly {
    readonly jobId: string;
    readonly pieces: number;
  }[];
  /** Why the others come back on the truck. Without it they are missing. */
  readonly back?: string;
}

/** How many of a pallet arrived, or that the customer sends it back. */
export function ArrivedPieces({
  pallet,
  customer,
  note,
  onSave,
}: {
  readonly pallet: ArrivalPallet;
  readonly customer: string;
  readonly note: NotAll | undefined;
  /** Nothing: all of it arrived after all. */
  readonly onSave: (note: NotAll | undefined) => void;
}) {
  const t = useTranslations("PalletsFloor.arrive");
  const format = useFormatter();
  const { id, code, pieces, product, shares } = pallet;
  const [typed, setTyped] = useState<number | null>(note?.arrived ?? pieces);
  // A job cannot have more on it than left.
  const count = useSharedCount(
    shares.map((share) => ({ ...share, toMake: 0 })),
    note?.jobs,
  );
  const [reasons, setReasons] = useState(false);
  const step = useWorkflowStep("back", ARRIVAL_SCOPE, reasons, () =>
    setReasons(false),
  );
  const whole = countsWhole(product.unit);
  const amount = (value: number) => `${format.number(value)} ${product.unit}`;
  const arrived = count.shared ? (count.fits ? count.total : null) : typed;
  const fits = arrived !== null && arrived >= 0 && arrived <= pieces;
  // Nobody has to type a 0 for a pallet that is not taken at all.
  const all = !fits || arrived === pieces || arrived === 0;
  /** Opened again, and left as it was: also why it comes back. */
  const same =
    note !== undefined &&
    arrived === note.arrived &&
    count.rows.every(
      (row, i) => !note.jobs || row.pieces === note.jobs[i]?.pieces,
    );
  const others = all ? pieces : roundPieces(pieces - arrived);
  const saved = (many: number, back?: string): NotAll => ({
    palletId: id,
    arrived: many,
    ...(count.shared && many > 0 ? count.args : {}),
    ...(back === undefined ? {} : { back }),
  });
  if (reasons && step.active)
    return (
      <GoesBack
        title={
          all
            ? t("goesBack", { pallet: code })
            : t("partGoesBack", { pallet: code, pieces: amount(others) })
        }
        customer={customer}
        note={t(all ? "scanIn" : "scanInPart")}
        reason={note?.back}
        onSave={(back) =>
          step.complete(() => onSave(saved(all ? 0 : arrived, back)))
        }
      />
    );
  return (
    <>
      <PackHeader
        title={code}
        meta={t("leftWith", { pieces: amount(pieces) })}
      />
      <div className="grid justify-items-center gap-3">
        <PalletPicture
          full={(arrived ?? 0) / pieces}
          others={
            count.shared
              ? count.rows.slice(1).map((row) => (row.pieces ?? 0) / pieces)
              : []
          }
        />
        {count.shared ? (
          <SharedCount
            count={count}
            label={t("count")}
            unit={product.unit}
            disabled={false}
            onChange={() => {}}
          />
        ) : (
          <NumberBox
            big
            steps
            className="w-full max-w-72 text-center"
            label={t("count")}
            unit={product.unit}
            whole={whole}
            min={0}
            max={pieces}
            value={typed}
            onChange={setTyped}
          />
        )}
        <p role="status" className="min-h-5 text-sm font-medium text-danger">
          {fits && arrived < pieces
            ? t(same && note?.back !== undefined ? "goBack" : "missing", {
                pieces: roundPieces(pieces - arrived),
              })
            : null}
        </p>
      </div>
      <StickyActionBar placement="responsive">
        <div className="grid gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              setReasons(true);
              step.enter();
            }}
          >
            <Undo2 aria-hidden="true" />
            {all
              ? t("sendBack")
              : t("sendRestBack", { pieces: amount(others) })}
          </Button>
          <Button
            className="h-14 text-lg"
            disabled={!fits}
            onClick={() =>
              onSave(
                arrived === pieces
                  ? undefined
                  : same
                    ? note
                    : saved(arrived ?? 0),
              )
            }
          >
            {t("save", { pieces: arrived ?? 0 })}
          </Button>
        </div>
      </StickyActionBar>
    </>
  );
}

/** Why the customer does not take it. */
function GoesBack({
  title,
  customer,
  note,
  reason,
  onSave,
}: {
  readonly title: string;
  readonly customer: string;
  readonly note: string;
  readonly reason: string | undefined;
  readonly onSave: (reason: string) => void;
}) {
  const t = useTranslations("PalletsFloor.arrive");
  const { reasonText } = useStockTexts();
  const [why, setWhy] = useState(reason);
  const name = useId();
  return (
    <>
      <PackHeader title={title} meta={t("notTaken", { customer })} />
      <fieldset className="grid gap-2">
        <legend className="sr-only">{t("why")}</legend>
        {RETURN_REASONS.map((code) => (
          <label
            key={code}
            className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-border-strong/40 px-3 text-base hover:bg-raised has-checked:border-link has-checked:bg-selected has-focus-visible:outline-2 has-focus-visible:outline-ring"
          >
            <input
              type="radio"
              className="size-4 accent-primary"
              name={name}
              checked={why === code}
              onChange={() => setWhy(code)}
            />
            {reasonText(code)}
          </label>
        ))}
      </fieldset>
      <p className="text-sm text-muted">{note}</p>
      <StickyActionBar placement="responsive">
        <Button
          className="h-14 w-full text-lg"
          disabled={why === undefined}
          onClick={() => {
            if (why) onSave(why);
          }}
        >
          <Undo2 aria-hidden="true" className="size-5" />
          {t("takeBack")}
        </Button>
      </StickyActionBar>
    </>
  );
}
