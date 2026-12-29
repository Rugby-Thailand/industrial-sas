"use client";

import { useEffect, useRef, useState } from "react";

import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { classifyOutcome, errorCode, type HrWriteState } from "../useHrWrite";
import type { FilePart, PeopleFile } from "./peopleFile";
import type { CheckedPerson } from "./useFileCheck";

type SendPart = FilePart<CheckedPerson> & {
  /** Kept until the server answers, so a part sent twice is saved once. */
  readonly requestId: string;
};
export interface ImportRun {
  readonly name: string;
  readonly file: PeopleFile;
  readonly parts: readonly SendPart[];
  /** Parts that are saved. */
  readonly done: number;
  /** What the server says it did, over the saved parts. */
  readonly created: number;
  readonly updated: number;
  /** Why it stands still; null while it saves and when it is done. */
  readonly stopped: {
    readonly kind: "REFUSED" | "DENIED" | "UNCERTAIN";
    /** Who somebody else changed after the check. */
    readonly changed: readonly string[];
  } | null;
}

/**
 * Saves the parts of a file one after the other. A part is all or nothing. It
 * stops at the first part that is not saved and goes on from there with the
 * same request, so nobody is made twice. A part with somebody who was changed
 * after the check is refused, so no colleague's work is lost. Nothing is kept in the browser: after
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
      const { requestId, csv, people } = now.parts[now.done]!;
      let answer: HrWriteState<{ created?: number; updated?: number }>;
      try {
        answer = classifyOutcome(
          await send({ requestId, csv, seen: people.map(({ seen }) => seen) }),
        );
      } catch (error) {
        const code = errorCode(error);
        answer =
          code === null ? { kind: "UNCERTAIN" } : { kind: "REFUSED", code };
      }
      now =
        answer.kind === "SAVED"
          ? {
              ...now,
              done: now.done + 1,
              created: now.created + (answer.value.created ?? 0),
              updated: now.updated + (answer.value.updated ?? 0),
            }
          : {
              ...now,
              stopped: {
                kind:
                  answer.kind === "REFUSED" || answer.kind === "DENIED"
                    ? answer.kind
                    : "UNCERTAIN",
                changed:
                  answer.kind === "REFUSED" && answer.code === "EMPLOYEE_STALE"
                    ? (answer.reason ?? "")
                        .split(",")
                        .flatMap((code) =>
                          people
                            .filter((person) => person.code === code)
                            .map(({ name }) => name || code),
                        )
                    : [],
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
      parts: readonly FilePart<CheckedPerson>[],
    ) =>
      void go({
        name,
        file,
        parts: parts.map((part) => ({
          ...part,
          requestId: crypto.randomUUID(),
        })),
        done: 0,
        created: 0,
        updated: 0,
        stopped: null,
      }),
    goOn: () => {
      if (run !== null) void go(run);
    },
    clear: () => setRun(null),
  };
}
