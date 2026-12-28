"use client";

import { Printer } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { useConvex } from "@/lib/convex/react";
import { jobRecordRef, type JobRecordPage } from "@/lib/convex/stockApi";
import { JobRecordPaper } from "./JobRecordPaper";

export interface JobRecordOf extends Pick<JobRecordPage, "job" | "items"> {
  /** When it was read. */
  readonly at: number;
}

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
  async function read(): Promise<JobRecordOf> {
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
      {failed ? <ErrorNotice message={t("failed")} /> : null}
      {paper ? (
        <JobRecordPaper record={paper} onDone={() => setPaper(null)} />
      ) : null}
    </>
  );
}
