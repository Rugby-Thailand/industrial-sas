"use client";

import { useCallback, useMemo } from "react";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { updateBrowserQuery } from "@/lib/browser/history";
import { guardedNavigate, traverseBack } from "@/lib/navigationGuard";
import { HOME, readPage, samePage, writePage, type DeskPage } from "./pages";

/** How many panel pages were opened on the way to this history entry. */
const DEPTH = "stockPanelDepth";

export interface DeskNavigation {
  readonly page: DeskPage;
  readonly buildingId: string | null;
  /** Opens a page as one Back step. Unsaved work asks first. */
  readonly open: (page: DeskPage, options?: OpenOptions) => void;
  /** To the page before this one, or to `parent` after a direct link. */
  readonly back: (parent?: DeskPage) => void;
}
export interface OpenOptions {
  /** In place of the page that is open: it is finished, or only a filter. */
  readonly replace?: boolean;
  /** Another building, with this page open. */
  readonly buildingId?: string;
  /**
   * What changes along with the page, such as the ticked pallets. It runs
   * once the way is free, so staying on a form leaves everything as it was.
   */
  readonly first?: () => void;
}

export function useDeskPage(): DeskNavigation {
  const { search, state } = useBrowserQuery();
  const query = useMemo(() => new URLSearchParams(search), [search]);
  const page = useMemo(() => readPage(query), [query]);
  const stored = state?.[DEPTH];
  const depth = typeof stored === "number" ? stored : 0;

  const open = useCallback<DeskNavigation["open"]>(
    (next, options = {}) => {
      const { replace = false, buildingId, first } = options;
      if (samePage(next, page) && buildingId === undefined) {
        first?.();
        return;
      }
      const write = () => {
        first?.();
        updateBrowserQuery(
          (fields) => {
            if (buildingId !== undefined) fields.set("building", buildingId);
            writePage(fields, next);
          },
          {
            mode: replace ? "replace" : "push",
            metadata: { [DEPTH]: replace ? depth : depth + 1 },
          },
        );
      };
      if (replace) write();
      else guardedNavigate(write);
    },
    [page, depth],
  );
  const back = useCallback<DeskNavigation["back"]>(
    (parent = HOME) => {
      if (depth > 0) traverseBack();
      else guardedNavigate(() => open(parent, { replace: true }));
    },
    [depth, open],
  );
  return { page, buildingId: query.get("building"), open, back };
}
