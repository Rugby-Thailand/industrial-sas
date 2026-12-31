"use client";

import { Layers2, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { NumberBox } from "@/features/storageKit";
import type { LoadPallet, PackBay, StickerPallet } from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";
import { countsWhole } from "../../../convex/model/stock/amounts";
import { roundPieces } from "../../../convex/model/stock/shipping";
import { jobPaint } from "./PalletPicture";
import { useDayWords } from "./useDayWords";

/** An open job whose pieces may stand on the same pallet. */
type Match = PackBay["matches"][number];

/** One of several jobs on a pallet, and how many pieces are of it. */
export interface JobOnIt {
  readonly id: string;
  readonly number: string;
  readonly pieces: number | null;
  readonly min: number;
  readonly max: number;
  /** Why it cannot stay as it is. */
  readonly error?: string | undefined;
}

/** All that stands on it, large, when each job has its own number below. */
export function TotalOnIt({
  label,
  pieces,
  unit,
}: {
  readonly label: string;
  readonly pieces: number;
  readonly unit: string;
}) {
  const format = useFormatter();
  return (
    <p className="text-center text-6xl leading-none font-semibold tracking-tight tabular-nums">
      <span className="sr-only">{label}: </span>
      {format.number(pieces)}
      <span className="block pt-1 text-sm leading-5 font-normal tracking-normal text-muted">
        {unit}
      </span>
    </p>
  );
}

/** The colour that the boxes of a job have in the picture above. */
function Swatch({ index }: { readonly index: number }) {
  return (
    <span
      aria-hidden="true"
      className="size-3.5 shrink-0 rounded-[3px] border border-border"
      style={{ background: jobPaint(index) }}
    />
  );
}

/** Of which of its jobs the pieces are, when only a part of a pallet goes. */
export function WhoseJob({
  shares,
  value,
  unit,
  onChoose,
}: {
  readonly shares: LoadPallet["shares"];
  readonly value: string | null;
  readonly unit: string;
  readonly onChoose: (share: LoadPallet["shares"][number]) => void;
}) {
  const t = useTranslations("PalletsFloor.shared");
  const tJobs = useTranslations("PalletsFloor.jobs");
  const format = useFormatter();
  const { short } = useDayWords();
  const name = useId();
  return (
    <fieldset className="grid w-full max-w-84 gap-2">
      <legend className="pb-2 text-center text-base font-medium">
        {t("whose")}
      </legend>
      {shares.map((share, index) => (
        <label
          key={share.id}
          className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border-strong/40 px-3 py-1.5 text-sm hover:bg-raised has-checked:border-link has-checked:bg-selected has-focus-visible:outline-2 has-focus-visible:outline-ring"
        >
          <input
            type="radio"
            className="sr-only"
            name={name}
            checked={share.id === value}
            onChange={() => onChoose(share)}
          />
          <Swatch index={index} />
          <span className="min-w-0 flex-1 wrap-anywhere">
            <span className="font-medium tabular-nums">{share.number}</span>{" "}
            <span className="text-muted">
              {share.deliveryOn === null
                ? tJobs("noDay")
                : short(share.deliveryOn)}
            </span>
          </span>
          <span className="shrink-0 tabular-nums">
            {format.number(share.pieces)} {unit}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** The jobs that share a pallet, each in the colour of its boxes above. */
export function JobsOnIt({
  jobs,
  unit,
  disabled,
  onChange,
  onRemove,
}: {
  readonly jobs: readonly JobOnIt[];
  readonly unit: string;
  readonly disabled: boolean;
  readonly onChange: (id: string, pieces: number | null) => void;
  /** Takes one off again. The first one stays: it is the job of the page. */
  readonly onRemove?: (id: string) => void;
}) {
  const t = useTranslations("PalletsFloor.shared");
  return (
    <ul aria-label={t("jobs")} className="grid w-full max-w-84 gap-1.5">
      {jobs.map(({ id, number, error, ...amount }, index) => (
        <li
          key={id}
          className={cn(
            "grid items-center gap-x-2",
            onRemove
              ? "grid-cols-[minmax(0,1fr)_9.5rem_2.25rem]"
              : "grid-cols-[minmax(0,1fr)_9.5rem]",
          )}
        >
          <span className="flex min-w-0 items-center gap-2 text-sm">
            <Swatch index={index} />
            <span className="min-w-0 wrap-anywhere tabular-nums">{number}</span>
          </span>
          <NumberBox
            steps
            labelHidden
            label={t("piecesOf", { job: number })}
            whole={countsWhole(unit)}
            value={amount.pieces}
            min={amount.min}
            max={amount.max}
            disabled={disabled}
            onChange={(pieces) => onChange(id, pieces)}
          />
          {onRemove && index > 0 ? (
            <IconButton
              label={t("remove", { job: number })}
              disabled={disabled}
              onClick={() => onRemove(id)}
            >
              <X aria-hidden="true" />
            </IconButton>
          ) : null}
          {error ? (
            <p role="alert" className="col-span-full text-sm text-danger">
              {error}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** What somebody types for each job. */
type Typed = readonly {
  readonly id: string;
  readonly number: string;
  readonly pieces: number | null;
}[];

/** What a count of these jobs says, with what was typed for each. */
export function sharedCount(
  was: StickerPallet["shares"],
  parts: Typed,
  setParts: (next: (parts: Typed) => Typed) => void,
) {
  const most = (i: number) => roundPieces(was[i]!.toMake + was[i]!.pieces);
  return {
    shared: was.length > 0,
    total: roundPieces(
      parts.reduce((sum, part) => sum + (part.pieces ?? 0), 0),
    ),
    changed: parts.some((part, i) => part.pieces !== was[i]!.pieces),
    /** Each has a number, and none is more than its job can take. */
    fits: parts.every(
      (part, i) => part.pieces !== null && part.pieces <= most(i),
    ),
    rows: parts.map((part, i) => ({ ...part, min: 0, max: most(i) })),
    /** For `packing.change`; nothing for a pallet of one job. */
    args: was.length
      ? {
          jobs: parts.map((part) => ({
            jobId: part.id,
            pieces: part.pieces ?? 0,
          })),
        }
      : {},
    set: (id: string, pieces: number | null) =>
      setParts((all) =>
        all.map((part) => (part.id === id ? { ...part, pieces } : part)),
      ),
  };
}

/**
 * How many are of each job on a shared pallet, as somebody counts it again.
 * Nobody can see that from the total, so it is asked job by job. Empty for a
 * pallet of one job.
 */
export function useSharedCount(
  shares: StickerPallet["shares"],
  /** What was typed for each job before, to go on from. */
  before?: readonly { readonly jobId: string; readonly pieces: number }[],
) {
  // As they were when somebody started to count.
  const [was] = useState(shares);
  const [parts, setParts] = useState<Typed>(() =>
    was.map((share) => ({
      ...share,
      pieces:
        before?.find(({ jobId }) => jobId === share.id)?.pieces ?? share.pieces,
    })),
  );
  return {
    ...sharedCount(was, parts, setParts),
    reset: () => setParts(was),
  };
}

/** All that stands on it, and below it how many are of each job. */
export function SharedCount({
  count,
  label,
  unit,
  disabled,
  onChange,
}: {
  readonly count: ReturnType<typeof sharedCount>;
  readonly label: string;
  readonly unit: string;
  readonly disabled: boolean;
  /** A refusal that was shown no longer speaks of these numbers. */
  readonly onChange: () => void;
}) {
  return (
    <>
      <TotalOnIt label={label} pieces={count.total} unit={unit} />
      <JobsOnIt
        jobs={count.rows}
        unit={unit}
        disabled={disabled}
        onChange={(jobId, next) => {
          onChange();
          count.set(jobId, next);
        }}
      />
    </>
  );
}

/** " +1" after the number of a job: so many other jobs share the pallet. */
export function MoreJobs({ count }: { readonly count: number }) {
  const t = useTranslations("PalletsFloor.shared");
  if (count < 1) return null;
  return (
    <>
      {" "}
      <span className="whitespace-nowrap">
        <span aria-hidden="true">+{count}</span>
        <span className="sr-only">{t("more", { count })}</span>
      </span>
    </>
  );
}

/** The small way in, at the last pallet of a job that leaves room on it. */
export function AnotherJob({
  disabled,
  onOpen,
}: {
  readonly disabled: boolean;
  readonly onOpen: () => void;
}) {
  const t = useTranslations("PalletsFloor.shared");
  return (
    <Button variant="ghost" size="sm" disabled={disabled} onClick={onOpen}>
      <Layers2 aria-hidden="true" />
      {t("add")}
    </Button>
  );
}

/** Which job stands on the pallet as well. Only those that may are listed. */
export function WhichJob({
  matches,
  unit,
  busy,
  onChoose,
}: {
  readonly matches: readonly Match[];
  readonly unit: string;
  /** The step for Back is not there yet. */
  readonly busy: boolean;
  readonly onChoose: (match: Match) => void;
}) {
  const t = useTranslations("PalletsFloor.shared");
  const tJobs = useTranslations("PalletsFloor.jobs");
  const format = useFormatter();
  const { full } = useDayWords();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className="grid gap-3">
      <div>
        <h2
          ref={heading}
          tabIndex={-1}
          className="text-lg leading-6 font-semibold outline-none"
        >
          {t("which")}
        </h2>
        <p className="text-sm leading-5 text-muted">
          {t("onlyThese")}
          <br />
          {t("notThese")}
        </p>
      </div>
      <RowList>
        {matches.map((match) => (
          <ListRow
            key={match.id}
            title={<span className="tabular-nums">{match.number}</span>}
            facts={
              match.deliveryOn === null
                ? tJobs("noDay")
                : full(match.deliveryOn)
            }
            value={t("toMake", {
              pieces: `${format.number(match.toMake)} ${unit}`.trim(),
            })}
            disabled={busy}
            onOpen={() => onChoose(match)}
          />
        ))}
      </RowList>
    </section>
  );
}
