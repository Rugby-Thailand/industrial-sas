import { preferences } from "./storage";

/**
 * Which sessions were ended on this device. The tab in which somebody signs
 * out writes it down, and every other tab asks Clerk whether it is so: a tab
 * that slept or had no connection does that once it is back.
 */
const ENDED = "session-ended:";
/** No tab that is still open asks about older ones. */
const KEEP_MS = 7 * 86_400_000;

/** Only what Clerk calls the session. Nobody can sign in with that. */
export function noteEndedSessions(sessionIds: readonly string[]) {
  const now = Date.now();
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index);
      if (
        key?.startsWith(ENDED) &&
        !(Number(localStorage.getItem(key)) > now - KEEP_MS)
      )
        localStorage.removeItem(key);
    }
  } catch {
    // Blocked storage holds nothing of ours.
  }
  for (const id of sessionIds) preferences.write(ENDED + id, now);
}

export const isEndedSession = (sessionId: string) =>
  preferences.has(ENDED + sessionId);

/** When another tab may have written one down, or this one is back. */
export function watchEndedSessions(look: () => void) {
  const stored = ({ key }: StorageEvent) => {
    if (key?.startsWith(ENDED)) look();
  };
  const seen = () => {
    if (document.visibilityState === "visible") look();
  };
  window.addEventListener("storage", stored);
  window.addEventListener("online", look);
  window.addEventListener("pageshow", look);
  document.addEventListener("visibilitychange", seen);
  return () => {
    window.removeEventListener("storage", stored);
    window.removeEventListener("online", look);
    window.removeEventListener("pageshow", look);
    document.removeEventListener("visibilitychange", seen);
  };
}
