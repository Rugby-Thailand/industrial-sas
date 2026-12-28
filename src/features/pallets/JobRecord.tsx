"use client";

import { Printer } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { useConvex } from "@/lib/convex/react";
import { jobRecordRef, type JobRecordPage } from "@/lib/convex/stockApi";
import { roundPieces } from "../../../convex/model/stock/shipping";
import { JobRecordPaper } from "./JobRecordPaper";

export interface JobRecordOf extends Pick<JobRecordPage, "job" | "items"> {
  /** When it was read. */
  readonly at: number;
}

/** So often it is read again while people work on the job. */
const MOST_READS = 4;

const fits = ({ job, items }: JobRecordOf) =>
  roundPieces(items.reduce((sum, { pieces }) => sum + pieces, 0)) ===
    job.here &&
  roundPieces(items.reduce((sum, { went }) => sum + went, 0)) ===
    roundPieces(job.left + job.missing);
const same = (a: JobRecordOf, b: JobRecordOf) =>
  JSON.stringify([a.job, a.items]) === JSON.stringify([b.job, b.items]);

/**
 * Prints the record of a job. All of its pallets are read first: half of them
 * on paper would look like all.
 */
export function JobRecord({
  warehouseId,
  jobId,
}: {
  readonly warehouseId: string;
  readonly jobId: string;
}) {
  const t = useTranslations("PalletsOffice.record");
  const convex = useConvex();
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [paper, setPaper] = useState<JobRecordOf | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  async function readAll(): Promise<JobRecordOf> {
    const items: JobRecordPage["items"][number][] = [];
    let cursor: string | undefined;
    for (;;) {
      const answer = await convex.query(jobRecordRef, {
        warehouseId,
        jobId,
        ...(cursor === undefined ? {} : { cursor }),
      });
      if (!answer.ok || !answer.value) throw new Error("No record");
      items.push(...answer.value.items);
      if (answer.value.cursor === null || !here.current)
        return { job: answer.value.job, items, at: Date.now() };
      cursor = answer.value.cursor;
    }
  }
  /**
   * Pieces can go onto another pallet between two pages, and then they are
   * read twice or not at all. So it is read again until the pallets hold what
   * the job says, or say the same twice.
   */
  async function read(): Promise<JobRecordOf> {
    let last = await readAll();
    for (let more = 0; more < MOST_READS && !fits(last); more++) {
      const again = await readAll();
      if (same(last, again)) return again;
      last = again;
    }
    if (fits(last)) return last;
    throw new Error("The job kept changing");
  }
  async function print() {
    setFailed(false);
    setReading(true);
    try {
      const record = await read();
      if (here.current) setPaper(record);
    } catch {
      if (here.current) setFailed(true);
    }
    if (here.current) setReading(false);
  }
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        pending={reading}
        disabled={paper !== null}
        onClick={() => void print()}
      >
        <Printer aria-hidden="true" />
        {t("print")}
      </Button>
      {failed ? (
        // Under the buttons it stands between.
        <div className="ml-2.5 basis-full">
          <ErrorNotice message={t("failed")} />
        </div>
      ) : null}
      {paper ? (
        <JobRecordPaper record={paper} onDone={() => setPaper(null)} />
      ) : null}
    </>
  );
}
