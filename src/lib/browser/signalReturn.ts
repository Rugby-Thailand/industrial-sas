/**
 * A phone can show bars and have no connection. The browser then says neither
 * "offline" nor, when the signal is back, "online", and whoever waits for that
 * goes on waiting: Convex up to 24 s before its next try and 60 s for one that
 * hangs, Clerk up to 50 s. Here one small request at a time looks whether the
 * server can be reached, and the app then says "online" itself.
 */

/** How long after one look the next one starts. */
export const LOOK_MS = 5_000;
/** The same, right after "online" was said and nobody has come back yet. */
export const SOON_MS = 2_000;
/** A look that takes longer has found no signal. */
export const LOOK_LIMIT_MS = 4_000;
/** So often "online" is said for one return. After that others have to wait. */
const TELL_TIMES = 3;
/**
 * What was asked for before the signal came back and has no answer after this
 * time never gets one. A look takes less, so a slow signal is not taken for it.
 */
export const HUNG_MS = 5_000;

/** Looks for the signal until the returned function is called. */
export function watchForSignal(url: string) {
  let told = 0;
  /** None while a look is on its way. */
  let timer: number | undefined;
  let abort = new AbortController();
  let over = false;

  const isThere = async () => {
    abort = new AbortController();
    const late = window.setTimeout(() => abort.abort(), LOOK_LIMIT_MS);
    try {
      // Any answer will do, so nothing is read and nothing is sent along.
      await fetch(`${url}/version`, {
        cache: "no-store",
        credentials: "omit",
        mode: "no-cors",
        signal: abort.signal,
      });
      return true;
    } catch {
      return false;
    } finally {
      window.clearTimeout(late);
    }
  };
  const look = async () => {
    timer = undefined;
    // Nobody waits for a page in the background, and the browser that knows it
    // is offline says itself when it is not any more.
    const looks =
      document.visibilityState !== "hidden" && navigator.onLine !== false;
    const there = looks && (await isThere());
    if (over) return;
    if (!there) told = 0;
    const tells = there && told < TELL_TIMES;
    if (tells) {
      told += 1;
      window.dispatchEvent(new Event("online"));
    }
    timer = window.setTimeout(look, tells ? SOON_MS : LOOK_MS);
  };
  const seen = () => {
    if (document.visibilityState === "hidden" || timer === undefined) return;
    window.clearTimeout(timer);
    void look();
  };
  // A link that only blinked is back before the first look.
  timer = window.setTimeout(look, LOOK_MS);
  document.addEventListener("visibilitychange", seen);
  return () => {
    over = true;
    window.clearTimeout(timer);
    abort.abort();
    document.removeEventListener("visibilitychange", seen);
  };
}

/**
 * The browser's socket, except that one which was being opened before the
 * signal came back is given up then, so that Convex opens another.
 */
export function returningSocket(): typeof WebSocket | undefined {
  if (typeof WebSocket === "undefined") return undefined;
  return class extends WebSocket {
    constructor(...args: ConstructorParameters<typeof WebSocket>) {
      super(...args);
      const since = performance.now();
      const returned = () => {
        if (this.readyState !== WebSocket.CONNECTING) stop();
        else if (performance.now() - since >= HUNG_MS) this.close();
      };
      const stop = () => window.removeEventListener("online", returned);
      window.addEventListener("online", returned);
      this.addEventListener("open", stop);
      this.addEventListener("close", stop);
    }
  };
}
