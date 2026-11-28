/**
 * History-state markers the app stamps on its own entries, and the reader of
 * the app entry depth. This leaf imports nothing, so the history writer
 * (`appHistory`), the query writer (`history`) and the navigation guard
 * bridge (`navigationGuard`) can all read it without importing each other.
 * `appHistory` re-exports these names for its existing callers.
 */

export const APP_ROUTE_ORIGIN_KEY = "appRouteOrigin";
export const APP_HISTORY_KEY = "appNavigationIndex";
/** The navigation guard owner's same-URL buffer entry carries this marker. */
export const GUARD_HISTORY_KEY = "__storageWorkspaceGuard";

/** Only entries visited in this app count; history.length includes other sites. */
export function appHistoryIndex(): number | undefined {
  return historyIndex(window.history.state);
}

/** The validated app depth stamped on a history state, if any. */
export function historyIndex(state: unknown): number | undefined {
  const value: unknown =
    state !== null && typeof state === "object" && APP_HISTORY_KEY in state
      ? state[APP_HISTORY_KEY]
      : undefined;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

/**
 * Workflow entry markers name the document that wrote them. A reload, a new
 * tab or a copied URL is another document: its markers own no live step here.
 * Not a secret; it only separates documents.
 */
const DOCUMENT_ENTRY_OWNER = Math.random().toString(36).slice(2, 10);
let entryOwners = 0;

/** A new entry-marker owner id, unique to this document. */
export function newEntryOwner(): string {
  return `${DOCUMENT_ENTRY_OWNER}.${++entryOwners}`;
}

/** A nonempty workflow entry marker that another document wrote. */
export function isForeignEntryMarker(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !value.startsWith(`${DOCUMENT_ENTRY_OWNER}.`)
  );
}
