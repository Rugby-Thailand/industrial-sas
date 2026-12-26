"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useStockCommand } from "@/features/storageKit";
import { packJobRefs, type PackJob } from "@/lib/convex/stockApi";
import { packedOf } from "../../../convex/model/stock/packJobs";
import { useDayWords } from "./useDayWords";

/** What was just done to a job, and what puts it back. */
export interface Said {
  readonly text: string;
  readonly undo?: {
    readonly jobId: string;
    readonly set: Partial<Pick<PackJob, "deliveryOn" | "ordered">>;
  };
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
    move(job: PackJob, day: string) {
      change.run({ ...start(job), deliveryOn: day }, () =>
        say({
          text: [
            t("moved", { number: job.number, day: full(day) }),
            ...(job.palletsHere
              ? [t("oldStickers", { count: job.palletsHere })]
              : []),
          ].join(" "),
          undo: { jobId: job.id, set: { deliveryOn: job.deliveryOn } },
        }),
      );
    },
    /** Done, no more to make. With nothing packed the job is cancelled. */
    finish(job: PackJob) {
      const packed = packedOf(job);
      finish.run(start(job), () => {
        const { number } = job;
        say({
          text: packed
            ? t("finished", { number, fewer: job.ordered - packed })
            : t("jobCancelled", { number }),
          undo: { jobId: job.id, set: { ordered: job.ordered } },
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
