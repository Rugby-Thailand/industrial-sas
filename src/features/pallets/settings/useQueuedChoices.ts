"use client";

import { useRef, useState } from "react";
import type { StockDone, StockFailure } from "@/features/storageKit";

/**
 * Saves every choice at once, one save after the other, so no control has to be
 * switched off while one runs. What is chosen meanwhile is kept and goes in one
 * piece after it, the last choice of each. A refusal drops what was not sent.
 */
export function useQueuedChoices<Choices extends object>(
  save: (
    set: Choices,
    /** The version the last save left behind, for settings that have one. */
    version: number | undefined,
    onDone: (done: StockDone) => void,
    onRefused: (failure: StockFailure) => void,
  ) => void,
) {
  /** Null: no save runs. Else what was chosen meanwhile. */
  const next = useRef<Partial<Choices> | null>(null);
  const [unsaved, setUnsaved] = useState<Partial<Choices>>({});

  function send(set: Partial<Choices>, has: object, version?: number) {
    next.current = {};
    const stop = () => {
      next.current = null;
      setUnsaved({});
    };
    save(
      set as Choices,
      version,
      (done) => {
        const now: Record<string, unknown> = { ...has, ...set };
        // What the server has by now is not sent again.
        const rest = Object.fromEntries(
          Object.entries(next.current ?? {}).filter(
            ([name, value]) => now[name] !== value,
          ),
        ) as Partial<Choices>;
        if (Object.keys(rest).length === 0) return stop();
        setUnsaved(rest);
        send(rest, now, done.version ?? version);
      },
      stop,
    );
  }

  return {
    unsaved,
    choose(
      set: Partial<Choices>,
      server: { readonly chosen: object; readonly version?: number },
    ) {
      setUnsaved((before) => ({ ...before, ...set }));
      if (next.current) next.current = { ...next.current, ...set };
      else send(set, server.chosen, server.version);
    },
  };
}
