"use client";

import { Check, Hourglass, MapPin, Minus, OctagonX, Truck } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Sign } from "@/components/signs/Sign";
import type { LoadCustomer, LoadPallet } from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";
import { CustomerMark } from "./CustomerSign";
import { NextMark } from "./NextSign";
import { PalletMini } from "./PalletMini";
import { useDayWords } from "./useDayWords";

/** Spots are named to the end of their row: "F1-L22", not "F1-L22-5". */
const rowOf = (place: string) => place.replace(/-\d+$/, "");
const MOST_PLACES = 3;

/**
 * How many of a customer's pallets are on, of those that can be. One on hold
 * cannot: a row is complete without it.
 */
export function countsOf({ pallets }: LoadCustomer) {
  const on = pallets.filter(({ state }) => state === "on").length;
  const free = pallets.flatMap(({ id, state }) =>
    state === "free" ? [id] : [],
  );
  return { on, all: on + free.length, free };
}
/** How many more the plan of the truck has, that are not here yet. */
export const comingOf = ({ coming = 0 }: LoadCustomer) => coming;
/** Why none of them can go, in the order in which it is said. */
const AWAY = ["other", "planned", "hold", "machine", "unstored"] as const;
/** So many unfinished pallets of a customer are named; the rest are counted. */
const MOST_NAMED = 3;

/** One customer: a tap on it takes all of its pallets, a tap on one only that. */
export function LoadRow({
  row,
  mayLoad,
  scans,
  onRow,
  onPallet,
}: {
  readonly row: LoadCustomer;
  readonly mayLoad: boolean;
  /** Stickers have to be read, so it shows which were. */
  readonly scans: boolean;
  readonly onRow: (at: number) => void;
  readonly onPallet: (pallet: LoadPallet, at: number) => void;
}) {
  const t = useTranslations("PalletsFloor.load");
  const format = useFormatter();
  const tPlan = useTranslations("PalletsFloor.plan");
  const tJobs = useTranslations("PalletsFloor.jobs");
  const { short } = useDayWords();
  const { customer, day, late, pallets, stop } = row;
  const { on, all: can } = countsOf(row);
  const coming = comingOf(row);
  const all = can + coming;
  const planned = [
    ...(stop === undefined ? [] : [tPlan("stop", { stop })]),
    ...(coming ? [tPlan("coming", { count: coming })] : []),
  ];
  const why = AWAY.filter((one) => pallets.some(({ state }) => state === one));
  const elsewhere = can === 0;
  const places = [
    ...new Set(
      pallets.flatMap(({ place, waits }) =>
        waits ? [t("waitingArea")] : place ? [rowOf(place)] : [],
      ),
    ),
  ];
  const Away =
    why[0] === "hold" || why[0] === "machine"
      ? OctagonX
      : why[0] === "unstored"
        ? MapPin
        : why.length
          ? Truck
          : Hourglass;
  const unfinished = pallets.filter(({ state }) => state === "machine");
  const facts = [
    ...planned,
    ...(day === null
      ? // Its day was taken off while it was on the truck.
        customer
        ? [tJobs("noDay")]
        : []
      : [late ? t("late", { day: short(day) }) : short(day)]),
    ...(places.length
      ? [
          places.slice(0, MOST_PLACES).join(", ") +
            (places.length > MOST_PLACES ? "…" : ""),
        ]
      : // All on the truck: one that left the waiting area has no place now.
        pallets.every(({ state }) => state === "on")
        ? []
        : [t("waits")]),
  ].join(" · ");
  const head = (
    <>
      <CustomerMark
        customer={customer}
        className={cn(
          on > 0 && "outline-[2.5px] outline-offset-2 outline-link",
          elsewhere && "opacity-40",
        )}
      >
        {on > 0 ? (
          <span className="absolute -right-1.5 -bottom-1.5 grid size-4.5 place-items-center rounded-full bg-link text-background">
            {on === all ? (
              <Check aria-hidden="true" className="size-3.5" strokeWidth={3} />
            ) : (
              <Minus aria-hidden="true" className="size-3.5" strokeWidth={3} />
            )}
          </span>
        ) : null}
      </CustomerMark>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "line-clamp-2 text-base leading-5 font-semibold wrap-anywhere",
            elsewhere ? "text-muted" : "text-text",
          )}
        >
          {customer?.name ?? t("noCustomer")}
        </span>
        <span
          className={cn(
            "block truncate text-xs leading-4",
            late && !elsewhere ? "text-danger" : "text-muted",
          )}
        >
          {elsewhere
            ? [...planned, ...why.map((one) => t(one))].join(" · ")
            : facts}
        </span>
      </span>
      {elsewhere ? (
        <Away aria-hidden="true" className="size-4.5 shrink-0 text-muted" />
      ) : (
        <span className="shrink-0 text-sm text-muted tabular-nums">
          <span className="sr-only">
            {on ? t("onOf", { on, all }) : t("here", { count: all })}
          </span>
          <span aria-hidden="true">
            {on ? `${format.number(on)} / ${format.number(all)}` : all}
          </span>
        </span>
      )}
      {customer?.company ? (
        <Sign
          kind="goods"
          company={customer.company}
          size={28}
          decorative
          {...(elsewhere ? { className: "opacity-40" } : {})}
        />
      ) : null}
    </>
  );
  const line = "flex min-h-11 w-full items-center gap-3 px-1 py-1 text-left";
  return (
    <li className="py-2">
      {elsewhere || !mayLoad ? (
        <div className={line}>{head}</div>
      ) : (
        <button
          type="button"
          aria-pressed={on === can}
          onClick={(event) => onRow(event.timeStamp)}
          className={cn(
            line,
            "cursor-pointer rounded-md focus-ring hover:bg-raised",
          )}
        >
          {head}
        </button>
      )}
      {unfinished.length ? (
        // Named, so that nobody wonders why the colour left them here.
        <ul className="pl-14 text-sm">
          {unfinished.slice(0, MOST_NAMED).map(({ id, code, next }) => (
            <li key={id} className="flex items-center gap-1.5">
              {next ? <NextMark next={next} size={16} /> : null}
              {next ? t(`unfinished.ask.${next}`, { pallet: code }) : code}
            </li>
          ))}
          {unfinished.length > MOST_NAMED ? (
            <li className="text-muted">+{unfinished.length - MOST_NAMED}</li>
          ) : null}
        </ul>
      ) : null}
      <ul className="flex flex-wrap pl-10">
        {pallets.map((pallet) => (
          <li key={pallet.id} data-pallet={pallet.id}>
            <OnePallet
              pallet={pallet}
              colour={customer?.company ? customer.colour : null}
              scans={scans}
              {...(mayLoad
                ? { onTap: (at: number) => onPallet(pallet, at) }
                : {})}
            />
          </li>
        ))}
      </ul>
    </li>
  );
}

function OnePallet({
  pallet,
  colour,
  scans,
  onTap,
}: {
  readonly pallet: LoadPallet;
  readonly colour: number | null;
  readonly scans: boolean;
  readonly onTap?: (at: number) => void;
}) {
  const t = useTranslations("PalletsFloor.load");
  const format = useFormatter();
  const { code, no, pieces, onPallet, place, state, scanned, product, shares } =
    pallet;
  const spot = pallet.waits ? t("waitingArea") : place;
  const on = state === "on";
  const part = onPallet > 0 ? pieces / onPallet : 1;
  const amount =
    part < 1
      ? t("partOf", {
          pieces: format.number(pieces),
          all: format.number(onPallet),
        })
      : format.number(pieces);
  const said = [
    code,
    ...(no === null ? [] : [t("no", { no })]),
    ...(shares.length ? [shares.map(({ number }) => number).join(" + ")] : []),
    product.name,
    `${amount} ${product.unit}`,
    ...(spot ? [spot] : []),
    t(`states.${state}`),
    ...(scanned ? [t("scanned")] : []),
  ].join(", ");
  const picture = (
    <PalletMini
      part={part}
      paint={
        on
          ? colour === null
            ? "var(--token-link)"
            : `var(--token-sign-${colour})`
          : undefined
      }
      pale={
        state === "other" ||
        state === "planned" ||
        state === "machine" ||
        state === "unstored" ||
        (scans && on && !scanned)
      }
      mark={
        state === "hold"
          ? "hold"
          : state === "other" || state === "planned"
            ? "truck"
            : scanned
              ? "scanned"
              : undefined
      }
    />
  );
  return onTap ? (
    <button
      type="button"
      aria-label={said}
      aria-pressed={on}
      title={said}
      onClick={(event) => onTap(event.timeStamp)}
      className="grid min-h-12 min-w-11 cursor-pointer place-items-center rounded-md focus-ring"
    >
      {picture}
    </button>
  ) : (
    <span
      role="img"
      aria-label={said}
      title={said}
      className="grid min-h-12 min-w-11 place-items-center"
    >
      {picture}
    </span>
  );
}
