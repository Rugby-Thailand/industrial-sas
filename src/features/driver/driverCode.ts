import { useSyncExternalStore } from "react";
import { isDriverCode } from "../../../convex/model/stock/driver";
import { CODE, TICKS } from "./takeCode";

function read(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Another code was scanned into this tab. `TAKE_CODE` heard it first. */
function onCode(tell: () => void) {
  window.addEventListener("hashchange", tell);
  return () => window.removeEventListener("hashchange", tell);
}

/** The code of this tab. Null: none that can be one. Undefined: not read yet. */
export function useDriverCode() {
  const code = useSyncExternalStore<string | null | undefined>(
    onCode,
    () => (window as { readonly driverCode?: string }).driverCode ?? read(CODE),
    () => undefined,
  );
  return code && isDriverCode(code) ? code : code === undefined ? code : null;
}

/** The code is over: this tab keeps nothing of it, and nothing it opened. */
export function forgetCode() {
  delete (window as { driverCode?: string }).driverCode;
  try {
    sessionStorage.removeItem(CODE);
    sessionStorage.removeItem(TICKS);
  } catch {
    // Then nothing was kept.
  }
}

/** What is ticked on this phone and not said yet. */
export interface Ticks {
  readonly numbers: readonly string[];
  /** Of the note that was shown when somebody began to tick. */
  readonly rev: number;
}

export function keptTicks(): Ticks | null {
  try {
    return JSON.parse(read(TICKS) ?? "null") as Ticks | null;
  } catch {
    return null;
  }
}

export function keepTicks(ticks: Ticks | null) {
  try {
    if (ticks) sessionStorage.setItem(TICKS, JSON.stringify(ticks));
    else sessionStorage.removeItem(TICKS);
  } catch {
    // They are only lost when the phone loads the page again.
  }
}
