"use client";

import { CircleCheck, Tag } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { JobPallet, PackBay } from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";
import {
  packedOf,
  palletsToMake,
  toMakeOf,
} from "../../../convex/model/stock/packJobs";
import { ClearBay } from "./ClearBay";
import { JobBlocks } from "./JobBlocks";

/** The pallets of the job as blocks, and how much of it is packed. */
export function JobProgress({ job }: { readonly job: PackBay["job"] }) {
  const t = useTranslations("PalletsFloor.pack");
  const format = useFormatter();
  const toMake = toMakeOf(job);
  return (
    <>
      <JobBlocks
        counts={{
          left: job.palletsLeft,
          here: job.palletsHere,
          make: palletsToMake(job),
        }}
        className="justify-center"
      />
      <p
        className={cn(
          "inline-flex items-center gap-1 text-sm tabular-nums",
          toMake ? "text-muted" : "font-medium text-success",
        )}
      >
        {toMake ? null : <CircleCheck aria-hidden="true" className="size-4" />}
        {t(toMake ? "packedOf" : "allPacked", {
          packed: format.number(packedOf(job)),
          ordered: format.number(job.ordered),
        })}
      </p>
    </>
  );
}

/**
 * A job with nothing left to make. No open pallet or number of pieces: they
 * would ask for another pallet. Its last number is what people look for.
 */
export function AllPacked({
  job,
  last,
  onLast,
}: {
  readonly job: PackBay["job"];
  readonly last: JobPallet | undefined;
  readonly onLast: (pallet: JobPallet) => void;
}) {
  const t = useTranslations("PalletsFloor.pack");
  return (
    <div className="grid justify-items-center gap-2 py-6">
      <ClearBay />
      <JobProgress job={job} />
      {last ? (
        <Button
          variant="ghost"
          className="h-auto flex-col gap-2 px-2 py-4"
          aria-label={t("last", { pallet: last.code })}
          onClick={() => onLast(last)}
        >
          <span className="text-[clamp(3rem,16vw,5.5rem)] leading-none font-bold tracking-tight whitespace-nowrap tabular-nums">
            {last.code}
          </span>
          <span className="inline-flex items-center gap-1 text-sm font-normal text-muted">
            <Tag aria-hidden="true" className="size-4" />
            {t("lastPallet", { no: last.no })}
          </span>
        </Button>
      ) : null}
    </div>
  );
}
