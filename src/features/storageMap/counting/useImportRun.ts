"use client";

import { ConvexError } from "convex/values";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { readAuthorizationRefusal } from "@/lib/authorization/refusalMessage";
import { drafts } from "@/lib/browser/storage";
import { useMutation } from "@/lib/convex/react";
import { stockImportRefs } from "@/lib/convex/stockApi";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import {
  decodeJob,
  newJob,
  progressOf,
  requestOf,
  withoutLine,
  type ImportJob,
  type ImportLine,
} from "./importJob";

export interface ImportFailure {
  readonly message: string;
  /** The row that was refused. It can be left out. */
  readonly line?: number;
}
interface Refusal {
  readonly code: string;
  readonly values?: Readonly<Record<string, string | number>>;
}
interface Answer {
  readonly value?:
    | { readonly written: true }
    | { readonly written: false; readonly error: Refusal };
}

/**
 * Adds a table part after part. It stops when somebody says so, when the page
 * is left and when a part is refused, and goes on where it was.
 */
export function useImportRun() {
  const t = useTranslations("StockCounting.import");
  const { building, warehouseId } = useDesk();
  const { errorText } = useStockTexts();
  const formatRefusal = useRefusalFormatter();
  const mutate = useMutation(stockImportRefs.run);
  const key = `stock-import:${warehouseId}:${building.id}`;
  const [job, setJob] = useState<ImportJob | null>(() =>
    drafts.read(key, decodeJob, null),
  );
  const [state, setState] = useState<"idle" | "running" | "stopping">("idle");
  const [failure, setFailure] = useState<ImportFailure | null>(null);
  const running = useRef(false);
  const stopped = useRef(false);
  useEffect(() => {
    stopped.current = false;
    // The part under way is still written down when its answer comes.
    return () => void (stopped.current = true);
  }, []);

  const keep = (next: ImportJob | null) => {
    if (next) drafts.write(key, next);
    else drafts.remove(key);
    setJob(next);
  };
  const failureOf = ({ code, values }: Refusal): ImportFailure => ({
    message: errorText(code, values),
    ...(typeof values?.line === "number" ? { line: values.line } : {}),
  });

  /** Sends one part. Null means that it is added. */
  async function send(one: ImportJob): Promise<ImportFailure | null> {
    try {
      const outcome = (await mutate({
        requestId: requestOf(one),
        warehouseId,
        buildingId: building.id,
        rows: one.parts[one.done]!.map((row) => ({ ...row })),
        first: one.done === 0,
      })) as Answer;
      const denied = readAuthorizationRefusal(outcome);
      if (denied)
        return {
          message: formatRefusal({ ...denied, featureLabel: t("title") }),
        };
      return outcome.value?.written === false
        ? failureOf(outcome.value.error)
        : null;
    } catch (error) {
      const data: unknown = error instanceof ConvexError ? error.data : null;
      return data && typeof data === "object" && "code" in data
        ? failureOf(data as Refusal)
        : { message: t("noAnswer") };
    }
  }
  async function go(from: ImportJob) {
    if (running.current) return;
    running.current = true;
    stopped.current = false;
    setFailure(null);
    setState("running");
    let now = from;
    keep(now);
    while (!progressOf(now).finished && !stopped.current) {
      const refused = await send(now);
      if (refused) {
        setFailure(refused);
        break;
      }
      now = { ...now, done: now.done + 1 };
      keep(now);
    }
    running.current = false;
    setState("idle");
  }

  return {
    job,
    state,
    failure,
    start: (rows: readonly ImportLine[]) =>
      void go(newJob(crypto.randomUUID(), rows)),
    goOn: () => {
      if (job) void go(job);
    },
    /** Leaves out a refused row, and goes on with the others. */
    leaveOut: (line: number) => {
      if (job) void go(withoutLine(job, line));
    },
    /** After the part that is under way. */
    stop: () => {
      stopped.current = true;
      setState("stopping");
    },
    /** What is not added yet is not added. */
    clear: () => {
      setFailure(null);
      keep(null);
    },
  };
}
export type ImportRun = ReturnType<typeof useImportRun>;
