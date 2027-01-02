"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId } from "react";
import type { ArrivalPallet, SendingPage } from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";
import { roundPieces } from "../../../convex/model/stock/shipping";
import type { NotAll } from "./ArrivedPieces";
import { PalletMini } from "./PalletMini";

/** What was said of a pallet that did not arrive as it left. */
const noteOf = ({ id, pieces, arrived, back }: ArrivalPallet) =>
  arrived < pieces
    ? { palletId: id, arrived, ...(back ? { back: "" } : {}) }
    : undefined;

/** Everything that left for a customer, and what is said of each pallet. */
export function SentPallets({
  sending: { customer, pallets, said },
  notes,
  onPallet,
}: {
  readonly sending: SendingPage;
  /** What somebody is about to say of them. */
  readonly notes: ReadonlyMap<string, NotAll>;
  readonly onPallet: ((palletId: string) => void) | undefined;
}) {
  const t = useTranslations("PalletsFloor.arrive");
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-1">
      <h2 id={id} className="text-sm font-medium text-muted">
        {t("pallets", { count: pallets.length })}
      </h2>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(5.75rem,1fr))] gap-1">
        {pallets.map((pallet) => (
          <li key={pallet.id}>
            <OnePallet
              pallet={pallet}
              colour={customer?.company ? customer.colour : null}
              note={said ? noteOf(pallet) : notes.get(pallet.id)}
              onTap={onPallet && (() => onPallet(pallet.id))}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function OnePallet({
  pallet: { code, pieces, product },
  colour,
  note,
  onTap,
}: {
  readonly pallet: ArrivalPallet;
  readonly colour: number | null;
  readonly note: NotAll | undefined;
  readonly onTap: (() => void) | undefined;
}) {
  const t = useTranslations("PalletsFloor.arrive");
  const format = useFormatter();
  const arrived = note?.arrived ?? pieces;
  const gone = roundPieces(pieces - arrived);
  const word = !note
    ? null
    : t(note.back === undefined ? "missing" : "goBack", { pieces: gone });
  const body = (
    <>
      <PalletMini
        size="big"
        part={arrived / pieces}
        pale={arrived === 0}
        paint={colour === null ? undefined : `var(--token-sign-${colour})`}
      />
      <span
        className={cn(
          "text-lg leading-6 font-semibold tabular-nums",
          note && "text-danger",
        )}
      >
        {format.number(arrived)}
      </span>
      <span className="text-xs leading-4 text-muted tabular-nums">{code}</span>
      {word ? (
        <span className="text-xs leading-4 font-medium text-danger">
          {word}
        </span>
      ) : null}
    </>
  );
  const box = "grid w-full justify-items-center rounded-md px-1 py-1.5";
  return onTap ? (
    <button
      type="button"
      title={product.name}
      aria-label={[
        code,
        product.name,
        `${format.number(arrived)} ${product.unit}`,
        word,
      ]
        .filter(Boolean)
        .join(", ")}
      onClick={onTap}
      className={cn(box, "cursor-pointer focus-ring hover:bg-raised")}
    >
      {body}
    </button>
  ) : (
    <div title={product.name} className={box}>
      {body}
    </div>
  );
}
