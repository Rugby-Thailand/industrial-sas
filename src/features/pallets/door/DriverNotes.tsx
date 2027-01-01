"use client";

import { ChevronDown, CircleCheck, Smartphone, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice } from "@/components/ui/Notice";
import { useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import {
  driverCodeRefs,
  type DriverCode,
  type DriverCodes,
  type DriverNote,
} from "@/lib/convex/driverApi";
import { palletLoadPath } from "@/lib/storageMapPaths";
import { cn } from "@/lib/utils";
import { CustomerMark } from "../CustomerSign";
import { CustomerSigns } from "../CustomerSigns";
import { useDayWords } from "../useDayWords";
import { useTruckWords } from "../useTruckWords";

type Said = DriverCode & { readonly note: DriverNote };
type Anyway = NonNullable<
  (typeof driverCodeRefs.yes)["_args"]["anyway"]
>[number];

/** What looks wrong at a truck but may be right, as at the loading page. */
const ASKS: ReadonlySet<string> = new Set<Anyway>([
  "SAME_COLOUR",
  "OTHER_DAY",
  "TOO_EARLY",
  "ON_A_PLAN",
]);

/**
 * What the drivers said on their own phones, on top of whatever is open. Yes
 * puts it on the truck and lets it leave, and no throws it away.
 */
export function DriverNotes({
  warehouseId,
  codes,
  stays,
  onLeft,
}: {
  readonly warehouseId: string;
  readonly codes: DriverCodes | undefined;
  /** Trucks that wait for the scans kept on this phone. */
  readonly stays?: { readonly truckId: string | null; readonly why: string };
  /** Shows the truck that left. Without it, that is said here. */
  readonly onLeft?: (truckId: string) => void;
}) {
  const t = useTranslations("PalletsFloor.door");
  // Asked here and not in the note: a note that left is gone from the page
  // before its answer is here.
  const yes = useStockCommand(driverCodeRefs.yes);
  const deny = useStockCommand(driverCodeRefs.no);
  /** The note that was answered last, and what was wanted all the same. */
  const [about, setAbout] = useState<{
    readonly codeId: string;
    readonly rev: number;
    readonly truck: string;
    readonly anyway: readonly Anyway[];
  }>();
  const [left, setLeft] = useState<{
    readonly truckId: string;
    readonly count: number;
  }>();
  const failure = yes.failure ?? deny.failure;
  const question =
    failure &&
    ASKS.has(failure.code) &&
    // The loading order is a must: nobody can take it along all the same.
    !failure.values?.["must"]
      ? (failure.code as Anyway)
      : undefined;
  const said = (codes?.codes ?? []).filter(
    (code): code is Said => code.note !== null,
  );
  /** The driver changed it, or somebody else answered it or filled the truck. */
  const other = /^DRIVER_(NOTE|TRUCK)_/.test(failure?.code ?? "");
  // What was wrong with a note says nothing about the one after it.
  const isAbout = ({ id, rev, note: { truck } }: Said) =>
    about?.codeId === id &&
    ((about.rev === rev && about.truck === truck) || other);
  const answer = (code: Said, take: boolean) => {
    const { id: codeId, rev, note } = code;
    const before = isAbout(code) && !other ? about!.anyway : [];
    const anyway =
      take && question && isAbout(code) ? [...before, question] : before;
    const { truck } = note;
    setAbout({ codeId, rev, truck, anyway });
    setLeft(undefined);
    (take ? deny : yes).clear();
    if (!take) return deny.run({ warehouseId, codeId, rev }, () => {});
    yes.run(
      {
        ...{ warehouseId, codeId, rev, truck },
        ...(anyway.length ? { anyway } : {}),
      },
      ({ documentId: truckId }) => {
        if (onLeft) yes.complete(() => onLeft(truckId));
        else setLeft({ truckId, count: note.pallets + note.besides });
      },
    );
  };
  return (
    <>
      {left ? (
        <p role="status" className="flex items-center gap-2 py-1">
          <CircleCheck aria-hidden="true" className="size-5 text-success" />
          <span className="font-semibold">
            {t("left", { count: left.count })}
          </span>
          <Link
            href={palletLoadPath(left.truckId)}
            className="inline-flex min-h-11 items-center text-link underline"
          >
            {t("see")}
          </Link>
        </p>
      ) : null}
      {/* The note is gone, so this stands by itself. */}
      {failure && other && !said.some(isAbout) ? (
        <ErrorNotice message={failure.message} />
      ) : null}
      {said.map((code) => {
        const mine = isAbout(code);
        return (
          <Note
            key={code.id}
            code={code}
            failure={mine ? failure?.message : undefined}
            asks={mine && question !== undefined}
            stays={stays?.truckId === code.truckId ? stays.why : undefined}
            busy={
              yes.busy || deny.busy ? (mine ? "this" : "another") : undefined
            }
            onAnswer={(take) => answer(code, take)}
          />
        );
      })}
    </>
  );
}

function Note({
  code: { truckId, no, time, note },
  failure,
  asks,
  stays,
  busy,
  onAnswer,
}: {
  readonly code: Said;
  readonly failure: string | undefined;
  /** It may be right all the same. */
  readonly asks: boolean;
  readonly stays: string | undefined;
  readonly busy: "this" | "another" | undefined;
  readonly onAnswer: (take: boolean) => void;
}) {
  const t = useTranslations("PalletsFloor.door");
  const tLoad = useTranslations("PalletsFloor.load");
  const tJobs = useTranslations("PalletsFloor.jobs");
  const format = useFormatter();
  const words = useTruckWords();
  const { full } = useDayWords();
  const id = useId();
  const mayLoad = useCan("stock", "handleGoods");
  const [open, setOpen] = useState(false);
  const customers = note.customers.flatMap(({ customer }) => customer ?? []);
  const pallets = note.customers.flatMap((row) => row.pallets);
  const parts = pallets.filter(({ part }) => part !== null).length;
  /** Pallets that are not for today, by their day. */
  const days = new Map<string, number>();
  for (const { day } of pallets)
    if (day) days.set(day, (days.get(day) ?? 0) + 1);
  /** Pallets that lost their day since. They stay until they have one. */
  const undated = pallets.filter(({ noDay }) => noDay).length;
  return (
    <section
      aria-labelledby={`${id}-took`}
      className="space-y-2 rounded-lg border border-link/70 bg-accent-surface p-3"
    >
      <div className="flex items-start gap-2">
        <Smartphone
          aria-hidden="true"
          className="mt-0.5 size-5 shrink-0 text-link"
        />
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-took`} className="text-base leading-6 font-semibold">
            {t("took", { count: note.pallets })}
          </h2>
          <p className="text-sm text-muted">
            {[
              t("of", { time }),
              ...(truckId === null ? [] : [words.truck(no)]),
            ].join(" · ")}
          </p>
          {note.besides ? (
            <p className="text-sm text-muted">
              {t("besides", { count: note.besides })}
            </p>
          ) : null}
          {parts ? (
            <p className="text-sm font-semibold text-warning">
              {t("parts", { count: parts })}
            </p>
          ) : null}
          {[...days].sort().map(([day, count]) => (
            <p key={day} className="text-sm font-semibold text-warning">
              {t("forDay", { count, day: full(day) })}
            </p>
          ))}
          {undated ? (
            <p className="text-sm font-semibold text-warning">
              {`${format.number(undated)} · ${tJobs("noDay")}`}
            </p>
          ) : null}
          {open ? null : (
            <div className="w-fit pt-1">
              <CustomerSigns customers={customers} />
            </div>
          )}
        </div>
        <IconButton
          label={t("which")}
          aria-expanded={open}
          aria-controls={open ? `${id}-which` : undefined}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown
            aria-hidden="true"
            className={cn(open && "rotate-180")}
          />
        </IconButton>
      </div>
      {open ? (
        <ul id={`${id}-which`} className="space-y-2">
          {note.customers.map(({ customer, pallets }) => (
            <li key={customer?.id ?? ""} className="flex items-start gap-3">
              <CustomerMark customer={customer} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold wrap-anywhere">
                  {customer?.name ?? tLoad("noCustomer")}
                </p>
                <ul className="flex flex-wrap gap-x-4 text-sm">
                  {pallets.map((pallet) => (
                    <li key={pallet.id}>
                      <span className="font-medium">{pallet.code}</span>
                      {pallet.place ? (
                        <span className="text-muted">{` · ${pallet.place}`}</span>
                      ) : null}
                      {pallet.part === null ? null : (
                        <span className="font-semibold text-warning">{` · ${t("part", { pieces: pallet.part })}`}</span>
                      )}
                      {pallet.day ? (
                        <span className="font-semibold text-warning">{` · ${full(pallet.day)}`}</span>
                      ) : pallet.noDay ? (
                        <span className="font-semibold text-warning">{` · ${tJobs("noDay")}`}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <ErrorNotice message={failure ?? null} />
      {stays ? <p className="text-sm text-muted">{stays}</p> : null}
      {mayLoad ? (
        <div className="flex items-center gap-2">
          <Button
            className="h-12 flex-1 text-base whitespace-normal"
            pending={busy === "this"}
            disabled={busy !== undefined || stays !== undefined}
            onClick={() => onAnswer(true)}
          >
            {t(asks ? "anyway" : "yes")}
          </Button>
          <IconButton
            label={t("no")}
            disabled={busy !== undefined}
            onClick={() => onAnswer(false)}
          >
            <X aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
    </section>
  );
}
