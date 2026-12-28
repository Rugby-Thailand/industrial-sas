"use client";

import {
  Check,
  ChevronDown,
  CircleCheck,
  Minus,
  QrCode,
  Truck,
  WifiOff,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { Sign } from "@/components/signs/Sign";
import { Button } from "@/components/ui/button";
import { LOCALES } from "@/i18n/routing";
import {
  useConvexConnectionState,
  useMutation,
  useQuery,
} from "@/lib/convex/react";
import { driverRefs, type DriverLook } from "@/lib/convex/driverApi";
import { cn } from "@/lib/utils";
import { DRIVER_LIMITS, DRIVER_PATH } from "../../../convex/model/stock/driver";
import {
  forgetCode,
  keepTicks,
  keptTicks,
  useDriverCode,
  type Ticks,
} from "./driverCode";

type Row = DriverLook["customers"][number];
type Pallet = Row["pallets"][number];

/**
 * The phone of a driver who scanned the code at the door. No login, no menu:
 * tap what was loaded and say so. Whether it counts, somebody here decides.
 */
export function DriverScreen() {
  const t = useTranslations("PalletsFloor.driver");
  const code = useDriverCode();
  const page = useQuery(driverRefs.look, code ? { code } : "skip");
  const [last, setLast] = useState<DriverLook>();
  if (page && page !== last) setLast(page);
  const over = code === null || page === null;
  useEffect(() => {
    if (page === null) forgetCode();
  }, [page]);
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col">
      <header className="flex items-start gap-3 px-4 pt-4 pb-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl leading-8 font-bold">{t("title")}</h1>
          {over ? null : <p className="text-base text-muted">{t("why")}</p>}
        </div>
        <Languages />
      </header>
      {over ? (
        <Message
          icon={<QrCode aria-hidden="true" className="size-16 text-muted" />}
          title={t("over")}
          text={t(last?.said ? "overSaid" : "overAsk")}
        />
      ) : page && code ? (
        <Loading key={code} code={code} page={page} />
      ) : (
        <Message
          icon={
            <Truck
              aria-hidden="true"
              className="size-16 animate-pulse text-muted motion-reduce:animate-none"
            />
          }
          title={t("loading")}
        />
      )}
    </main>
  );
}

/** Plain links: the tab keeps the code and what is ticked. */
function Languages() {
  const t = useTranslations("PalletsFloor.driver");
  const locale = useLocale();
  return (
    <nav aria-label={t("language")} className="-mr-2 flex shrink-0">
      {LOCALES.map((one) => (
        <a
          key={one}
          href={`${DRIVER_PATH}/${one}`}
          lang={one}
          aria-current={one === locale ? "page" : undefined}
          className={cn(
            "grid min-h-11 min-w-10 place-items-center text-base",
            one === locale ? "font-bold" : "text-muted underline",
          )}
        >
          {one === "th" ? "ไทย" : one.toUpperCase()}
        </a>
      ))}
    </nav>
  );
}

function Message({
  icon,
  title,
  text,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly text?: string;
}) {
  return (
    <div
      role="status"
      className="grid flex-1 content-center justify-items-center gap-3 px-6 pb-24 text-center"
    >
      {icon}
      <p className="text-2xl font-bold">{title}</p>
      {text ? <p className="text-lg">{text}</p> : null}
    </div>
  );
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((one) => b.includes(one));

function Loading({
  code,
  page,
}: {
  readonly code: string;
  readonly page: DriverLook;
}) {
  const t = useTranslations("PalletsFloor.driver");
  const { isWebSocketConnected } = useConvexConnectionState();
  const say = useMutation(driverRefs.say);
  // Null: this phone shows the note as it is.
  const [mine, setMine] = useState<Ticks | null>(keptTicks);
  const [seen, setSeen] = useState(page);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const change = (ticks: Ticks | null) => {
    setMine(ticks);
    keepTicks(ticks);
  };
  if (page !== seen) {
    setSeen(page);
    // Somebody said no, or another phone took it back. The ticks stay.
    if (!mine && seen.said && !page.said)
      setMine({ numbers: seen.said, rev: seen.rev });
  }

  const states = new Map(
    page.customers.flatMap(({ pallets }) =>
      pallets.map(({ number, state }) => [number, state] as const),
    ),
  );
  const free = (numbers: readonly string[]) =>
    numbers.filter((number) => states.get(number) === "free");
  const said = page.said ?? [];
  const ticked = free(mine?.numbers ?? said);
  // One that was said can stay after all. Then it has to be said again.
  const settled =
    said.length > 0 &&
    !page.customers.some((row) => takenOf(row, said) > row.goes) &&
    same(ticked, free(said)) &&
    said.every((number) => /^(free|on)$/.test(states.get(number) ?? ""));
  const other =
    mine !== null && mine.rev !== page.rev && !same(mine.numbers, said);
  const tooMany = ticked.length > DRIVER_LIMITS.pallets;
  /** Of whom more is ticked than goes with this truck. */
  const over = page.customers.find((row) => takenOf(row, ticked) > row.goes);
  const waits = tooMany || over !== undefined;

  const tick = (numbers: readonly string[], on: boolean) => {
    setProblem(undefined);
    change({
      numbers: [
        ...ticked.filter((number) => !numbers.includes(number)),
        ...(on ? numbers : []),
      ],
      // What another phone said since stays announced until it is answered.
      rev: mine?.rev ?? page.rev,
    });
  };
  const send = async () => {
    setProblem(undefined);
    setSending(true);
    change({ numbers: ticked, rev: mine?.rev ?? page.rev });
    try {
      const answer = await say({ code, pallets: ticked, rev: page.rev });
      if (answer.said) change(null);
      // The page itself shows that the note or the code is another one.
      else if (answer.why === "NOT_THESE" || answer.why === "TOO_OFTEN")
        setProblem(t(answer.why));
    } catch {
      setProblem(t("failed"));
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      {page.customers.length ? (
        <ul className="flex-1 divide-y divide-border px-4">
          {page.customers.map((row, index) => (
            <Customer
              // Two customers can have one name.
              key={`${index} ${row.customer.name}`}
              row={row}
              ticked={ticked}
              disabled={sending}
              onTick={tick}
            />
          ))}
        </ul>
      ) : (
        <Message
          icon={<Truck aria-hidden="true" className="size-16 text-muted" />}
          title={t("empty")}
        />
      )}
      {page.more ? (
        <p className="px-4 py-3 text-base text-muted">{t("more")}</p>
      ) : null}
      <footer className="sticky bottom-0 grid gap-2 border-t border-border-strong bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {other && !sending ? (
          <div
            role="status"
            className="flex min-h-11 items-center gap-3 text-base font-semibold text-warning"
          >
            <p className="flex-1">
              {page.said ? t("other", { count: page.said.length }) : t("gone")}
            </p>
            {page.said ? (
              <Button variant="outline" onClick={() => change(null)}>
                {t("show")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {problem || waits ? (
          <p role="alert" className="text-base font-semibold text-danger">
            {over
              ? t("tooMany", { customer: over.customer.name, goes: over.goes })
              : tooMany
                ? t("most", { most: DRIVER_LIMITS.pallets })
                : problem}
          </p>
        ) : null}
        {isWebSocketConnected ? null : (
          <p role="status" className="flex items-center gap-2 text-base">
            <WifiOff aria-hidden="true" className="size-5 shrink-0" />
            {t("noSignal")}
          </p>
        )}
        {settled && !sending ? (
          <div role="status" className="flex items-center gap-3 py-1">
            <CircleCheck
              aria-hidden="true"
              className="size-10 shrink-0 text-success"
            />
            <div>
              <p className="text-xl font-bold">
                {t("said", { count: said.length })}
              </p>
              <p className="text-base">{t("change")}</p>
            </div>
          </div>
        ) : (
          <Button
            className="h-16 w-full text-xl font-bold"
            pending={sending}
            disabled={waits || (!ticked.length && !said.length)}
            onClick={() => void send()}
          >
            {ticked.length
              ? t("took", { count: ticked.length })
              : t(said.length ? "nothing" : "tap")}
          </Button>
        )}
      </footer>
    </>
  );
}

/** The numbers a driver can tick. */
const freeOf = ({ pallets }: Pick<Row, "pallets">) =>
  pallets.flatMap(({ number, state }) => (state === "free" ? [number] : []));
const takenOf = (row: Pick<Row, "pallets">, ticked: readonly string[]) =>
  freeOf(row).filter((number) => ticked.includes(number)).length;

function Customer({
  row,
  ticked,
  disabled,
  onTick,
}: {
  readonly row: Row;
  readonly ticked: readonly string[];
  readonly disabled: boolean;
  readonly onTick: (numbers: readonly string[], on: boolean) => void;
}) {
  const t = useTranslations("PalletsFloor.driver");
  const [open, setOpen] = useState(false);
  const { customer, pallets, goes } = row;
  const free = freeOf(row);
  // Only the driver knows which of them are on the truck.
  const some = goes < free.length;
  const on = pallets.filter(({ state }) => state === "on").length;
  const scan = pallets.some(({ state }) => state === "scan");
  const taken = takenOf(row, ticked);
  const all = free.length > 0 && taken === goes;
  const places = [
    ...new Set(pallets.flatMap(({ place }) => (place ? [place] : []))),
  ];
  return (
    <li className="py-1">
      <div className="flex items-center">
        <button
          type="button"
          {...(some
            ? { "aria-expanded": open }
            : { "aria-pressed": all ? true : taken ? "mixed" : false })}
          disabled={disabled || !free.length}
          onClick={() => (some ? setOpen(!open) : onTick(free, !all))}
          className="flex min-h-20 min-w-0 flex-1 cursor-pointer items-center gap-4 py-2 text-left focus-ring disabled:cursor-not-allowed"
        >
          <Mark customer={customer}>
            {all ? (
              <Check aria-hidden="true" className="size-8" strokeWidth={3} />
            ) : taken ? (
              <Minus aria-hidden="true" className="size-8" strokeWidth={3} />
            ) : null}
          </Mark>
          <span className="min-w-0">
            <span className="block text-xl leading-7 font-bold wrap-anywhere">
              {customer.name}
            </span>
            <span
              className={cn(
                "block text-base",
                taken > goes && "font-semibold text-danger",
              )}
            >
              {free.length
                ? some
                  ? t("goes", { goes, count: free.length })
                  : taken && !all
                    ? t("some", { taken, count: free.length })
                    : t("pallets", { count: free.length })
                : on
                  ? null
                  : t(scan ? "scan" : "stays")}
              {on ? (
                <span className="font-semibold text-success">
                  {free.length ? " · " : null}
                  {t("onMany", { count: on })}
                </span>
              ) : null}
            </span>
            {places.length ? (
              <span className="block truncate text-base text-muted">
                {places.join(", ")}
              </span>
            ) : null}
          </span>
        </button>
        <button
          type="button"
          aria-expanded={open}
          aria-label={t("which", { customer: customer.name })}
          onClick={() => setOpen(!open)}
          className="grid size-14 shrink-0 cursor-pointer place-items-center focus-ring"
        >
          <ChevronDown
            aria-hidden="true"
            className={cn("size-7", open && "rotate-180")}
          />
        </button>
      </div>
      {open ? (
        <ul className="grid grid-cols-2 gap-2 pb-3">
          {pallets.map((pallet) => (
            <li key={pallet.number}>
              <One
                pallet={pallet}
                ticked={ticked.includes(pallet.number)}
                disabled={disabled}
                onTick={(yes) => onTick([pallet.number], yes)}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** The customer's round sticker, large. Whoever has none gets a ring. */
function Mark({
  customer: { colour, company },
  children,
}: {
  readonly customer: Row["customer"];
  readonly children: ReactNode;
}) {
  const sign = colour !== null && company !== null;
  return (
    <span
      className={cn(
        "relative grid size-14 shrink-0 place-items-center rounded-full",
        !sign && "border-2 border-dashed border-muted",
      )}
    >
      {sign ? (
        <Sign
          kind="customer"
          colour={colour}
          company={company}
          size={56}
          decorative
        />
      ) : null}
      {children ? (
        <span className="absolute inset-0 grid place-items-center rounded-full bg-primary text-primary-foreground">
          {children}
        </span>
      ) : null}
    </span>
  );
}

function One({
  pallet: { number, place, state },
  ticked,
  disabled,
  onTick,
}: {
  readonly pallet: Pallet;
  readonly ticked: boolean;
  readonly disabled: boolean;
  readonly onTick: (on: boolean) => void;
}) {
  const t = useTranslations("PalletsFloor.driver");
  return (
    <button
      type="button"
      aria-pressed={ticked}
      disabled={disabled || state !== "free"}
      onClick={() => onTick(!ticked)}
      className={cn(
        "flex min-h-14 w-full cursor-pointer items-center gap-2 rounded-lg border-2 px-3 py-1 text-left focus-ring disabled:cursor-not-allowed",
        ticked
          ? "border-link bg-selected text-link"
          : "border-border-strong disabled:border-dashed",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-lg leading-6 font-bold wrap-anywhere">
          {number}
        </span>
        <span className="block text-base leading-5">
          {state === "free" ? place : t(state)}
        </span>
      </span>
      {ticked || state === "on" ? (
        <Check
          aria-hidden="true"
          className={cn("size-6 shrink-0", state === "on" && "text-success")}
          strokeWidth={3}
        />
      ) : null}
    </button>
  );
}
