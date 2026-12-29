"use client";

import { useState } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";

import { useHrWrite, type HrWriteState } from "../useHrWrite";
import { sameValue } from "./ruleVersions";

/**
 * A page's unsaved change to one saved record. It keeps the version that was
 * on screen when the change began, so a save that somebody else overtook is
 * refused; after that refusal the next save uses the newest version.
 */
export function useVersionedDraft<Draft>({
  intent,
  saved,
  version,
  stale,
  asIs = false,
}: {
  readonly intent: string;
  readonly saved: Draft;
  readonly version: number;
  /** The code that says the version was old. */
  readonly stale: string;
  /** What is shown is a proposal, which may be saved without a change. */
  readonly asIs?: boolean;
}) {
  const [edit, setEdit] = useState<{
    readonly draft: Draft;
    readonly version: number | null;
  } | null>(null);
  const expectedVersion = edit?.version ?? version;
  const write = useHrWrite(intent, undefined, expectedVersion);
  const dirty = edit !== null && !sameValue(edit.draft, saved);
  useDraftGuard(dirty, () => setEdit(null), write.pending);
  const done = (state: HrWriteState<unknown>) => {
    if (state.kind === "SAVED") setEdit(null);
    else if (state.kind === "REFUSED" && state.code === stale)
      setEdit((current) =>
        current === null ? null : { ...current, version: null },
      );
  };
  return {
    draft: edit?.draft ?? saved,
    dirty,
    write,
    change: (draft: Draft) => {
      if (write.state.kind !== "IDLE") write.reset();
      setEdit({ draft, version: edit === null ? version : edit.version });
    },
    submit: (
      send: (requestId: string, expectedVersion: number) => Promise<unknown>,
    ) => {
      if ((dirty || asIs) && !write.locked)
        void write
          .submit((requestId) => send(requestId, expectedVersion))
          .then(done);
    },
    retry: () => void write.retry().then(done),
  };
}
