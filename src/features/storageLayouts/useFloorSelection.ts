"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { StorageZoneRow } from "@/lib/convex/storageLayoutApi";
import { useWorkspaceQuery } from "./useWorkspaceQuery";

/** One floor-scoped selection feeds the map, collection and inline inspector. */
export function useFloorSelection(
  scope: string,
  zones: readonly StorageZoneRow[],
) {
  const query = useWorkspaceQuery();
  const [selection, setSelection] = useState<{
    scope: string;
    id: string | undefined;
  }>({ scope, id: undefined });
  const selectedZoneId =
    selection.scope === scope &&
    zones.some((zone) => zone.zoneId === selection.id)
      ? selection.id
      : undefined;
  if (
    selection.scope !== scope ||
    (selection.id !== undefined && selectedZoneId === undefined)
  ) {
    setSelection({ scope, id: undefined });
  }
  const setSelectedZoneId = useCallback(
    (id: string | undefined) => setSelection({ scope, id }),
    [scope],
  );
  const followedLink = useRef<{ scope: string; intent: string } | undefined>(
    undefined,
  );
  useEffect(() => {
    const followSelection = () => {
      const editZone = new URLSearchParams(query).get("editZone");
      const hash = window.location.hash;
      const requested =
        editZone ??
        (hash.startsWith("#storage-zone-")
          ? hash.slice("#storage-zone-".length)
          : undefined);
      const intent = editZone === null ? hash : `editZone=${editZone}`;
      if (
        followedLink.current?.scope === scope &&
        followedLink.current.intent === intent
      )
        return;
      followedLink.current = undefined;
      if (requested && zones.some((zone) => zone.zoneId === requested)) {
        followedLink.current = { scope, intent };
        setSelection({ scope, id: requested });
      }
    };
    followSelection();
    window.addEventListener("hashchange", followSelection);
    return () => window.removeEventListener("hashchange", followSelection);
  }, [query, scope, zones]);
  return { selectedZoneId, setSelectedZoneId };
}
