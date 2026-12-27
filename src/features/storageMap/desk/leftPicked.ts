/**
 * The ticked pallets of a page that somebody left the map from, so that Back
 * finds the page as it was. Only a reload forgets them, as it does anyway.
 */
let left:
  { readonly search: string; readonly picked: ReadonlySet<string> } | undefined;
const NONE: ReadonlySet<string> = new Set();

export function leavePicked(picked: ReadonlySet<string>) {
  left = { search: window.location.search, picked };
}

/** What was ticked when this very page was left. */
export const pickedBack = () =>
  typeof window !== "undefined" && left?.search === window.location.search
    ? left.picked
    : NONE;

export function forgetLeftPicked() {
  left = undefined;
}
