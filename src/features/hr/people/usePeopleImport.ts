"use client";

import { useEffect, useRef, useState } from "react";

import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { classifyOutcome, errorCode, type HrWriteState } from "../useHrWrite";
import type { FilePart, PeopleFile } from "./peopleFile";

/** What the check of the file said will happen. */
export interface Expected {
  readonly created: number;
  readonly updated: number;
}
type SendPart = FilePart & {
  /** Kept until the server answers, so a part sent twice is saved once. */
  readonly requestId: string;
};
export interface ImportRun {
  readonly name: string;
  readonly file: PeopleFile;
  readonly parts: readonly SendPart[];
  /** Parts that are saved. */
  readonly done: number;
  readonly expected: Expected;
  /** Why it stands still; null while it saves and when it is done. */
  readonly stopped: {
    readonly kind: "REFUSED" | "DENIED" | "UNCERTAIN";
  } | null;
}

/**
 * Saves the parts of a file one after the other. A part is all or nothing. It
 * stops at the first part that is not saved and goes on from there with the
 * same request, so nobody is made twice. Nothing is kept in the browser: after
 * a reload the same file finds the saved people unchanged by their code.
 */
export function usePeopleImport() {
  const send = useMutation(hrRefs.importPeople);
  const [run, setRun] = useState<ImportRun | null>(null);
  const busy = useRef(false);
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);

  async function go(from: ImportRun) {
    if (busy.current) return;
    busy.current = true;
    let now: ImportRun = { ...from, stopped: null };
    setRun(now);
    while (now.done < now.parts.length && !left.current) {
      const { requestId, csv } = now.parts[now.done]!;
      let answer: HrWriteState<unknown>;
      try {
        answer = classifyOutcome(await send({ requestId, csv }));
      } catch (error) {
        const code = errorCode(error);
        answer =
          code === null ? { kind: "UNCERTAIN" } : { kind: "REFUSED", code };
      }
      now =
        answer.kind === "SAVED"
          ? { ...now, done: now.done + 1 }
          : {
              ...now,
              stopped: {
                kind:
                  answer.kind === "REFUSED" || answer.kind === "DENIED"
                    ? answer.kind
                    : "UNCERTAIN",
              },
            };
      setRun(now);
      if (now.stopped !== null) break;
    }
    busy.current = false;
  }

  return {
    run,
    start: (
      name: string,
      file: PeopleFile,
      parts: readonly FilePart[],
      expected: Expected,
    ) =>
      void go({
        name,
        file,
        parts: parts.map((part) => ({
          ...part,
          requestId: crypto.randomUUID(),
        })),
        done: 0,
        expected,
        stopped: null,
      }),
    goOn: () => {
      if (run !== null) void go(run);
    },
    clear: () => setRun(null),
  };
}
