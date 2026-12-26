"use client";

import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";

export type OwnLetter = Extract<
  RefValue<typeof hrRefs.myWarnings>,
  { readonly ok: true }
>["items"][number];

/** The warning letters written to the reader, newest first. */
export function useOwnLetters(active = true) {
  const outcome = useQuery(hrRefs.myWarnings, active ? {} : "skip");
  const letters: readonly OwnLetter[] =
    outcome?.ok && outcome.value.ok ? outcome.value.items : [];
  return {
    outcome,
    letters,
    waiting: letters.filter(({ status }) => status === "ISSUED"),
  };
}
