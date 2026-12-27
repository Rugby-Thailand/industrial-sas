import { isGuardTraversal } from "@/lib/navigationGuard";
import { appHistoryIndex } from "./appHistoryMarkers";
import { removeBrowserQueryKeys, updateBrowserQuery } from "./history";

/**
 * What is open on a page, such as a truck or a pallet, is in its address. The
 * camera or a question over the page has an entry of its own above it, and the
 * phone's Back takes that away with all that was written into it. So what is
 * written meanwhile is written into the entries below as well, as soon as the
 * browser is back on one of them.
 */
interface Below {
  readonly path: string;
  /** The entry of the page itself. */
  readonly first: number;
  readonly values: Map<string, string | null>;
}
let below: Below | undefined;

/** The steps that lie over the page now, and the entry under them all. */
function over() {
  const state = window.history.state as Record<string, unknown> | null;
  const keys: string[] = [];
  let first = Infinity;
  for (const [key, value] of new URLSearchParams(window.location.search)) {
    const index = state?.[`${key}OriginIndex`];
    if (value !== "1" || typeof state?.[`${key}Origin`] !== "string") continue;
    if (typeof index !== "number" || index >= (appHistoryIndex() ?? Infinity))
      continue;
    keys.push(key);
    first = Math.min(first, index);
  }
  return keys.length ? { keys, first } : undefined;
}

function forget() {
  below = undefined;
  window.removeEventListener("popstate", onPop, true);
}

function onPop() {
  if (!below || isGuardTraversal()) return;
  const { path, first, values } = below;
  const here = appHistoryIndex() ?? first;
  const same = window.location.pathname === path;
  if (same && here >= first) {
    const query = new URLSearchParams(window.location.search);
    if ([...values].some(([key, value]) => query.get(key) !== value))
      // Before the router and the pages read the address.
      updateBrowserQuery((next) => {
        for (const [key, value] of values)
          if (value === null) next.delete(key);
          else next.set(key, value);
      });
  }
  if (!same || here <= first) forget();
}

/**
 * Opens something else on this page. `push`: Back returns to what was open.
 * Whatever lies over the page may stay there, and closing it, in any way,
 * changes nothing of this.
 */
export function updatePageAddress(
  change: (query: URLSearchParams) => void,
  mode: "push" | "replace" = "replace",
) {
  const cover = over();
  if (!cover) {
    forget();
    updateBrowserQuery(change, { mode });
    return;
  }
  const { keys, first } = cover;
  if (mode === "push" && first === (appHistoryIndex() ?? 0) - 1) {
    // Another view comes, so what lies over this one is over. It gives its
    // entry to that view: Back then leads to this one, as always.
    forget();
    const query = new URLSearchParams(
      removeBrowserQueryKeys(window.location.search, keys),
    );
    change(query);
    updateBrowserQuery(() => {}, {
      rawSearch: `?${query}`,
      metadata: Object.fromEntries(
        keys.flatMap((key) =>
          ["Origin", "OriginIndex", "Entry"].map((name) => [
            key + name,
            undefined,
          ]),
        ),
      ),
    });
    return;
  }
  const before = new URLSearchParams(window.location.search);
  updateBrowserQuery(change, { mode });
  if (mode === "push") return;
  const path = window.location.pathname;
  if (below?.path !== path || below.first !== first) {
    forget();
    below = { path, first, values: new Map() };
    window.addEventListener("popstate", onPop, true);
  }
  const after = new URLSearchParams(window.location.search);
  for (const key of new Set([...before.keys(), ...after.keys()]))
    if (before.get(key) !== after.get(key))
      below!.values.set(key, after.get(key));
}
