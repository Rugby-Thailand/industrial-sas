"use client";

import { ConvexError } from "convex/values";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStockTexts } from "@/features/storageKit";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { readAuthorizationRefusal } from "@/lib/authorization/refusalMessage";
import { drafts } from "@/lib/browser/storage";
import { useMutation } from "@/lib/convex/react";
import { jobImportRefs } from "@/lib/convex/stockApi";
import {
  JOB_ROWS_A_PART,
  type JobRow,
} from "../../../convex/model/stock/jobRows";

type Values = Readonly<Record<string, string | number>>;

/** A row that waits for somebody, and why. */
export interface ForYou {
  readonly ref: number;
  readonly number: string;
  readonly code: string;
  readonly values?: Values | undefined;
}

/** What a row's reason says, with the names of the columns in words. */
export function useProblemText() {
  const t = useTranslations("PalletsOffice.import");
  const { errorText } = useStockTexts();
  return useCallback(
    (code: string, values: Values = {}) =>
      errorText(
        code,
        typeof values["columns"] === "string"
          ? {
              columns: values["columns"]
                .split(",")
                .map((name) => t(`columns.${name}` as "columns.number"))
                .join(", "),
            }
          : values,
      ),
    [t, errorText],
  );
}

type Outcome<Value> =
  | {
      readonly value?:
        | ({ readonly written: true } & Value)
        | {
            readonly written: false;
            readonly error: {
              readonly code: string;
              readonly values?: Values;
            };
          };
    }
  | undefined;

/** Sends one command; the answer is what it did, or why it did not. */
export function useImportCall() {
  const t = useTranslations("PalletsOffice.import");
  const { errorText } = useStockTexts();
  const formatRefusal = useRefusalFormatter();
  return async <Value>(
    send: () => Promise<unknown>,
  ): Promise<{ readonly done: Value } | { readonly failure: string }> => {
    try {
      const outcome = (await send()) as Outcome<Value>;
      const denied = readAuthorizationRefusal(outcome);
      if (denied)
        return {
          failure: formatRefusal({ ...denied, featureLabel: t("title") }),
        };
      const value = outcome?.value;
      if (value?.written) return { done: value };
      const { code, values } = value?.error ?? { code: "UNKNOWN" };
      return { failure: errorText(code, values) };
    } catch (error) {
      const data: unknown = error instanceof ConvexError ? error.data : null;
      return data && typeof data === "object" && "code" in data
        ? { failure: errorText(String(data.code)) }
        : { failure: t("noAnswer") };
    }
  };
}

/** An import that is under way, or just done. It is kept in the browser. */
export interface JobRun {
  readonly id: string;
  readonly label: string;
  readonly rows: readonly JobRow[];
  /** Rows of the file that are not sent. */
  readonly forYou: readonly ForYou[];
  /** Rows that are saved. */
  readonly done: number;
  readonly importId?: string | undefined;
}

export function decodeRun(value: unknown): JobRun | null {
  const run = value as Partial<JobRun> | null;
  return typeof run?.id === "string" &&
    typeof run.label === "string" &&
    typeof run.done === "number" &&
    Array.isArray(run.rows) &&
    run.rows.every((row) => typeof row?.number === "string") &&
    Array.isArray(run.forYou)
    ? (run as JobRun)
    : null;
}

/**
 * Saves the rows part after part. It stops when somebody says so, when the
 * page is left and when a part is refused, and goes on where it was. A part
 * keeps its request id, so one that is sent again changes nothing.
 */
export function useJobImport(warehouseId: string) {
  const mutate = useMutation(jobImportRefs.run);
  const call = useImportCall();
  const key = `job-import:${warehouseId}`;
  const [job, setJob] = useState<JobRun | null>(() =>
    drafts.read(key, decodeRun, null),
  );
  const [state, setState] = useState<"idle" | "running" | "stopping">("idle");
  const [failure, setFailure] = useState<string>();
  const running = useRef(false);
  const stopped = useRef(false);
  useEffect(() => {
    stopped.current = false;
    // The part under way is still written down when its answer comes.
    return () => void (stopped.current = true);
  }, []);

  const keep = (next: JobRun | null) => {
    if (next) drafts.write(key, next);
    else drafts.remove(key);
    setJob(next);
  };

  async function go(from: JobRun) {
    if (running.current) return;
    running.current = true;
    stopped.current = false;
    setFailure(undefined);
    setState("running");
    let now = from;
    keep(now);
    while (now.done < now.rows.length && !stopped.current) {
      const rows = now.rows.slice(now.done, now.done + JOB_ROWS_A_PART);
      const answer = await call<{ readonly documentId: string }>(() =>
        mutate({
          requestId: `jobs-import-${now.id}-${now.done}`,
          warehouseId,
          label: now.label,
          rows: [...rows],
          ...(now.importId ? { importId: now.importId } : {}),
        } as never),
      );
      if ("failure" in answer) {
        setFailure(answer.failure);
        break;
      }
      now = {
        ...now,
        done: now.done + rows.length,
        importId: answer.done.documentId,
      };
      keep(now);
    }
    running.current = false;
    setState("idle");
  }

  return {
    job,
    state,
    failure,
    start: (label: string, rows: readonly JobRow[], forYou: ForYou[]) =>
      void go({ id: crypto.randomUUID(), label, rows, forYou, done: 0 }),
    goOn: () => {
      if (job) void go(job);
    },
    /** After the part that is under way. */
    stop: () => {
      stopped.current = true;
      setState("stopping");
    },
    /** What is not saved yet is not saved. */
    clear: () => {
      setFailure(undefined);
      keep(null);
    },
  };
}
export type JobImport = ReturnType<typeof useJobImport>;
