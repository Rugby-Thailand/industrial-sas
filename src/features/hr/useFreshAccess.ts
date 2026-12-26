"use client";

import { useAuth, useReverification } from "@clerk/nextjs";
import { isReverificationCancelledError } from "@clerk/nextjs/errors";
import { ConvexHttpClient } from "convex/browser";
import type { FunctionReference } from "convex/server";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useAppEnvironment } from "@/components/providers/EnvironmentProvider";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { usePrepareClerkUi } from "@/components/providers/IdentityProvider";
import { onNavigationIntent } from "@/lib/navigationGuard";

import {
  PayslipAccessError,
  payslipReverificationHint,
  requirePayslipOutcome,
} from "./payslipClient";

/** The server wants a more recent sign-in, at most this many minutes old. */
class FreshSignInNeeded extends Error {
  constructor(readonly minutes: number) {
    super("REVERIFICATION_REQUIRED");
  }
}
const DEFAULT_MINUTES = 10;

interface Refused {
  readonly written: false;
  readonly error: { readonly code: string; readonly reason?: string };
}
type Outcome<Value> =
  { readonly ok: false } | { readonly ok: true; readonly value: Value };

/** A client of its own: amounts never enter the live query cache. */
export interface FreshClient {
  readonly http: ConvexHttpClient;
  /**
   * An audited command. A refusal ends the look; a sign-in that is too old
   * opens Clerk's own dialog and asks again.
   */
  readonly ask: <Args extends { requestId: string }, Value>(
    ref: FunctionReference<"mutation", "public", Args, Outcome<Value>>,
    args: Omit<Args, "requestId">,
    options?: { readonly requestId?: string; readonly minutes?: number },
  ) => Promise<Exclude<Value, Refused>>;
}

export type FreshAccess<Value> = ReturnType<typeof useFreshAccess<Value>>;

/** What is on the screen, and until when it may stay there. */
export interface Shown<Value> {
  readonly value: Value;
  readonly until: number;
}
interface Run {
  /** Leave what is shown in place, for one more file or page. */
  readonly keep?: boolean;
  /** Give up on what is still being asked; its answer is dropped. */
  readonly replace?: boolean;
}
const pageAddress = () => window.location.pathname + window.location.search;

/**
 * Amounts that open after a recent sign-in, checked by the server. They are
 * cleared when the sign-in is too old, when the page is hidden or left, and
 * when the account, the session or `target` changes. A late answer is dropped.
 */
export function useFreshAccess<Value>(target: string) {
  const { getToken, isSignedIn, sessionId } = useAuth();
  const { identityKey } = useHrAccess();
  const scope = `${identityKey ?? ""}:${sessionId ?? ""}:${String(isSignedIn)}:${target}`;
  const { convexUrl } = useAppEnvironment();
  // The dialog opens in the page's language.
  const prepareClerkUi = usePrepareClerkUi();
  const currentScope = useRef(scope);
  const generation = useRef(0);
  const mounted = useRef(true);
  const [entry, setEntry] = useState<
    (Shown<Value> & { readonly scope: string }) | null
  >(null);
  const [action, setAction] = useState<{
    readonly scope: string;
    readonly pending: boolean;
    readonly error?: string;
  }>({ scope, pending: false });
  const [clock, setClock] = useState(() => Date.now());
  /** Opened before in this scope: the sign-in may still be recent enough. */
  const [openedIn, setOpenedIn] = useState<string | null>(null);
  const pending = action.scope === scope && action.pending;
  const shown =
    entry?.scope === scope && entry.until > clock && isSignedIn ? entry : null;
  const hide = () => {
    generation.current++;
    setEntry(null);
    setAction({ scope: currentScope.current, pending: false });
  };
  useLayoutEffect(() => {
    currentScope.current = scope;
    generation.current++;
  }, [scope]);
  useEffect(() => {
    mounted.current = true;
    const page = pageAddress();
    const clear = () => {
      generation.current++;
      setEntry(null);
      setAction({ scope: currentScope.current, pending: false });
    };
    const visibility = () => {
      if (document.visibilityState === "hidden") clear();
    };
    const navigationClick = (event: MouseEvent) => {
      if (event.target instanceof Element) {
        const link = event.target.closest("a[href]");
        if (link && !link.hasAttribute("download")) clear();
      }
    };
    // Back may only close a dialog or drop a draft on this same page.
    const historyStep = () => {
      if (pageAddress() !== page) clear();
    };
    // Hide amounts only once a navigation is permitted; never block it.
    const unregister = onNavigationIntent(clear);
    document.addEventListener("click", navigationClick, true);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", clear);
    window.addEventListener("popstate", historyStep);
    return () => {
      mounted.current = false;
      unregister();
      document.removeEventListener("click", navigationClick, true);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("popstate", historyStep);
    };
  }, []);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(
      () => {
        generation.current++;
        setEntry(null);
        setAction({
          scope: currentScope.current,
          pending: false,
          error: "EXPIRED",
        });
      },
      Math.max(0, shown.until - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [shown]);

  const request = useReverification(
    async (
      read: (client: FreshClient) => Promise<unknown>,
      /** Kept when the dialog asks again, so each command stays the same one. */
      requestIds: string[],
    ) => {
      if (!convexUrl || !isSignedIn) throw new PayslipAccessError("DENIED");
      const token = await getToken({ template: "convex", skipCache: true });
      if (!token) throw new PayslipAccessError("DENIED");
      const http = new ConvexHttpClient(convexUrl);
      http.setAuth(token);
      let asked = 0;
      try {
        return {
          answer: await read({
            http,
            ask: async (ref, { ...args }, options) => {
              const own = (requestIds[asked++] ??= crypto.randomUUID());
              const value = requirePayslipOutcome(
                await http.mutation(ref, {
                  ...args,
                  requestId: options?.requestId ?? own,
                } as never),
              ) as { readonly written: boolean };
              if (value.written) return value as never;
              const { code, reason } = (value as Refused).error;
              if (code === "REVERIFICATION_REQUIRED")
                throw new FreshSignInNeeded(
                  options?.minutes ?? (Number(reason) || DEFAULT_MINUTES),
                );
              throw new PayslipAccessError(code);
            },
          }),
        };
      } catch (error) {
        if (error instanceof FreshSignInNeeded)
          return payslipReverificationHint(error.minutes);
        throw error;
      } finally {
        http.clearAuth();
      }
    },
  );
  /**
   * Ask, then settle: what `settle` answers is shown, and `null` shows
   * nothing new, for a file that only downloads.
   */
  const run = async <Answer>(
    read: (client: FreshClient) => Promise<Answer>,
    settle: (
      answer: Answer,
      isCurrent: () => boolean,
    ) => Shown<Value> | null | Promise<Shown<Value> | null>,
    { keep = false, replace = false }: Run = {},
  ): Promise<"DONE" | "REFUSED" | "FAILED" | "DROPPED"> => {
    if (pending && !replace) return "DROPPED";
    prepareClerkUi();
    const operation = ++generation.current;
    const isCurrent = () =>
      mounted.current &&
      currentScope.current === scope &&
      generation.current === operation &&
      document.visibilityState !== "hidden";
    if (!keep) setEntry(null);
    setAction({ scope, pending: true });
    try {
      const result = (await request(read, [])) as
        { answer: Answer } | { clerk_error: unknown };
      if (!isCurrent()) return "DROPPED";
      if ("clerk_error" in result)
        throw new PayslipAccessError("REVERIFICATION_REQUIRED");
      const next = await settle(result.answer, isCurrent);
      if (!isCurrent()) return "DROPPED";
      if (next !== null) {
        if (next.until <= Date.now())
          throw new PayslipAccessError("PAYSLIP_TICKET_EXPIRED");
        setClock(Date.now());
        setEntry({ ...next, scope });
        setOpenedIn(scope);
      }
      setAction({ scope, pending: false });
      return "DONE";
    } catch (error) {
      if (!isCurrent()) return "DROPPED";
      // Closing the dialog is an answer, not a failure.
      const cancelled = isReverificationCancelledError(error);
      const refused = error instanceof PayslipAccessError;
      if (!keep) setEntry(null);
      setAction({
        scope,
        pending: false,
        ...(cancelled ? {} : { error: refused ? error.code : "FAILED" }),
      });
      return refused ? "REFUSED" : "FAILED";
    }
  };
  const error = action.scope === scope ? action.error : undefined;
  return {
    shown,
    pending,
    error,
    hiddenAgain: openedIn === scope && error === undefined,
    /** Without a session there is nobody to ask. */
    ready: Boolean(isSignedIn),
    hide,
    run,
    open: (
      read: (client: FreshClient) => Promise<Shown<Value>>,
      options?: Run,
    ) => run(read, (answer) => answer, options),
  };
}
