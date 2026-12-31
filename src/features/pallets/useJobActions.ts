"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useStockCommand, type StockDone } from "@/features/storageKit";
import { packJobRefs, type PackJob } from "@/lib/convex/stockApi";
import { packedOf } from "../../../convex/model/stock/packJobs";
import type { FilledJob } from "./jobDraft";
import { useDayWords } from "./useDayWords";

/** What was just done to a job, and what puts it back. */
export interface Said {
  readonly text: string;
  /** The day a job just left and the day it moved to, for the calendar leaf. */
  readonly moved?: {
    /** Null: no day yet. */
    readonly from: string | null;
    readonly to: string | null;
    readonly rev: number;
  };
  readonly undo?: {
    readonly jobId: string;
    readonly number: string;
    /** The job as this change left it. Somebody may have changed it since. */
    readonly rev: number;
    readonly set: Partial<FilledJob<string | null>> & {
      /** The other jobs that changed with it. */
      readonly together?: string[];
    };
  };
}
const undoOf = (
  { id, number }: PackJob,
  { rev }: StockDone,
  set: NonNullable<Said["undo"]>["set"],
): Pick<Said, "undo"> =>
  rev === undefined ? {} : { undo: { jobId: id, number, rev, set } };

/** Said after a new day: the stickers on pallets here still show the old one. */
export function useOldStickers() {
  const t = useTranslations("PalletsOffice");
  return (job: PackJob, day: string | null) =>
    job.palletsHere && day !== job.deliveryOn
      ? ` ${t(job.deliveryOn === null ? "oldStickersNoDay" : "oldStickers", { count: job.palletsHere })}`
      : "";
}

/**
 * The one-tap changes of a job. They belong to the page, not to the row: a
 * row leaves its place as soon as its new day arrives, before the answer.
 */
export function useJobActions(
  warehouseId: string,
  say: (said: Said) => void,
  onCancelled: () => void,
) {
  const t = useTranslations("PalletsOffice");
  const { full } = useDayWords();
  const oldStickers = useOldStickers();
  const change = useStockCommand(packJobRefs.change);
  const finish = useStockCommand(packJobRefs.finish);
  const [jobId, setJobId] = useState<string>();
  const failure = change.failure ?? finish.failure;
  const start = (job: PackJob) => {
    change.clear();
    finish.clear();
    setJobId(job.id);
    return { warehouseId, jobId: job.id, rev: job.rev };
  };
  return {
    busy: change.busy || finish.busy,
    /** Why the last change of this job was refused. */
    failureOf: (job: PackJob) =>
      jobId === job.id ? failure?.message : undefined,
    /** Null takes its day off: it is kept until the customer needs it. */
    move(job: PackJob, day: string | null) {
      change.run({ ...start(job), deliveryOn: day }, (done) =>
        say({
          text:
            (day === null
              ? t("dayOff", { number: job.number, name: job.customer.name })
              : t(job.deliveryOn === null ? "dayGiven" : "moved", {
                  number: job.number,
                  day: full(day),
                })) + oldStickers(job, day),
          moved: { from: job.deliveryOn, to: day, rev: done.rev ?? job.rev },
          ...undoOf(job, done, { deliveryOn: job.deliveryOn }),
        }),
      );
    },
    /** Done, no more to make. With nothing packed the job is cancelled. */
    finish(job: PackJob) {
      const packed = packedOf(job);
      // A pallet that was packed since makes it something else than was said.
      finish.run({ ...start(job), cancel: !packed }, (done) => {
        const { number } = job;
        say({
          text: packed
            ? t("finished", { number, fewer: job.ordered - packed })
            : t("jobCancelled", { number }),
          ...undoOf(job, done, { ordered: job.ordered }),
        });
        if (!packed) onCancelled();
      });
    },
    reopen(job: PackJob) {
      change.run(start(job), () =>
        say({ text: t("openAgain", { number: job.number }) }),
      );
    },
  };
}
export type JobActions = ReturnType<typeof useJobActions>;
