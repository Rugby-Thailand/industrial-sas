import { isGuardTraversal } from "@/lib/navigationGuard";
import { appHistoryIndex } from "./appHistoryMarkers";
import {
  browserQueryEvent,
  committedPathname,
  removeBrowserQueryKeys,
  updateBrowserQuery,
} from "./history";

/**
 * What the address names now. A page that is opened by a link is drawn once
 * before the router writes its address, and `useBrowserQuery` still has the
 * one of the page before. Ask here in a layout effect: by then it is written.
 */
export const inPageAddress = (key: string) =>
  new URLSearchParams(window.location.search).get(key);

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
  /** The last one that this is about. What was opened later is another page. */
  last: number;
  readonly values: Map<string, string | null>;
}
let belows: readonly Below[] = [];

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

function setBelows(next: readonly Below[]) {
  belows = next;
  if (next.length) window.addEventListener("popstate", onPop, true);
  else window.removeEventListener("popstate", onPop, true);
}
/** The entries from this one on have what they need. Those below still wait. */
function onlyUnder(index: number) {
  for (const one of belows) one.last = Math.min(one.last, index - 1);
  setBelows(belows.filter(({ first, last }) => last >= first));
}

function onPop() {
  if (isGuardTraversal()) return;
  const here = appHistoryIndex() ?? 0;
  const one = belows.find(({ first, last }) => first <= here && here <= last);
  if (one?.path === window.location.pathname) {
    const query = new URLSearchParams(window.location.search);
    if ([...one.values].some(([key, value]) => query.get(key) !== value))
      // Before the router and the pages read the address.
      updateBrowserQuery((next) => {
        for (const [key, value] of one.values)
          if (value === null) next.delete(key);
          else next.set(key, value);
      });
  }
  onlyUnder(here);
}

/**
 * What came while the guard takes its own entry out of the history, after a
 * save for example. Written at once, it would be lost with that entry.
 */
let waiting: readonly { readonly path: string; readonly write: () => void }[] =
  [];
function writeWaiting() {
  if (isGuardTraversal()) return;
  window.removeEventListener(browserQueryEvent, writeWaiting);
  const all = waiting;
  waiting = [];
  for (const { path, write } of all)
    if (path === window.location.pathname) write();
}

/**
 * Opens something else on this page. `push`: Back returns to what was open.
 * Whatever lies over the page may stay there, and closing it, in any way,
 * changes nothing of this.
 */
export function updatePageAddress(
  change: (query: URLSearchParams) => void,
  mode: "push" | "replace" = "replace",
  /** What this entry of the history is to remember. */
  metadata: Readonly<Record<string, unknown>> = {},
) {
  if (isGuardTraversal()) {
    const write = () => updatePageAddress(change, mode, metadata);
    waiting = [...waiting, { path: committedPathname(), write }];
    // The guard says so with this event once it is done.
    window.addEventListener(browserQueryEvent, writeWaiting);
    return;
  }
  writeWaiting();
  const cover = over();
  const here = appHistoryIndex() ?? 0;
  if (!cover) {
    onlyUnder(here);
    updateBrowserQuery(change, { mode, metadata });
    return;
  }
  const { keys, first } = cover;
  if (mode === "push" && first === here - 1) {
    // Another view comes, so what lies over this one is over. It gives its
    // entry to that view: Back then leads to this one, as always.
    onlyUnder(here);
    const query = new URLSearchParams(
      removeBrowserQueryKeys(window.location.search, keys),
    );
    change(query);
    updateBrowserQuery(() => {}, {
      rawSearch: `?${query}`,
      metadata: {
        ...metadata,
        ...Object.fromEntries(
          keys.flatMap((key) =>
            ["Origin", "OriginIndex", "Entry"].map((name) => [
              key + name,
              undefined,
            ]),
          ),
        ),
      },
    });
    return;
  }
  const before = new URLSearchParams(window.location.search);
  updateBrowserQuery(change, { mode, metadata });
  if (mode === "push") return;
  const path = window.location.pathname;
  let below = belows.find((one) => one.first === first && one.path === path);
  if (!below) {
    onlyUnder(first);
    below = { path, first, last: here, values: new Map() };
    setBelows([...belows, below]);
  }
  below.last = here;
  const after = new URLSearchParams(window.location.search);
  for (const key of new Set([...before.keys(), ...after.keys()]))
    if (before.get(key) !== after.get(key))
      below.values.set(key, after.get(key));
}
