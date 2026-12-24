"use client";

import { useMemo } from "react";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQueries } from "@/lib/convex/react";
import { lotRefs } from "@/lib/convex/stockApi";
import { MAX_LOT, lotKey } from "../../../../convex/model/stock/receiving";
import { useDesk } from "../desk/DeskContext";
import type { CameLine } from "./receiveDraft";

type Problem = RefValue<typeof lotRefs.check>;
type Answer =
  | { readonly ok: true; readonly value: Problem }
  | { readonly ok: false }
  | Error
  | undefined;

/** Asks the server about each lot and date while they are typed. */
export function useLotChecks(lines: readonly CameLine[]) {
  const { warehouseId, today } = useDesk();
  const wanted = JSON.stringify(
    lines.flatMap(({ key, productId, lot, expiresOn }) => {
      const code = lotKey(lot);
      return code && code.length <= MAX_LOT
        ? [{ key, productId, code, ...(expiresOn ? { expiresOn } : {}) }]
        : [];
    }),
  );
  const asked = useDebouncedSearch(wanted);
  const requests = useMemo(
    () =>
      Object.fromEntries(
        (
          JSON.parse(asked) as {
            readonly key: number;
            readonly productId: string;
            readonly code: string;
          }[]
        ).map(({ key, ...lot }) => [
          String(key),
          { query: lotRefs.check, args: { warehouseId, today, ...lot } },
        ]),
      ),
    [asked, warehouseId, today],
  );
  const answers = useQueries(requests) as Record<string, Answer>;
  /** Null while it is typed, too: the server looks once more on saving. */
  return (key: number): Problem => {
    const answer = asked === wanted ? answers[key] : undefined;
    return answer && "ok" in answer && answer.ok ? answer.value : null;
  };
}
