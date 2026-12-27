"use client";

import { useAuth, useClerk } from "@clerk/nextjs";
import {
  ConvexProvider,
  ConvexProviderWithAuth,
  ConvexReactClient,
  useConvexAuth,
} from "convex/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  QueryKeepAlive,
  QueryKeepAliveContext,
} from "@/lib/convex/queryKeepAlive";
import { HUNG_MS, returningSocket } from "@/lib/browser/signalReturn";
import { useAppEnvironment } from "./EnvironmentProvider";
import { RetryContext } from "./SessionRetryContext";

type TokenRequest = { forceRefreshToken: boolean };
type AuthAdapter = {
  isLoading: boolean;
  isAuthenticated: boolean;
  fetchAccessToken: (request: TokenRequest) => Promise<string | null>;
};
const AdapterContext = createContext<AuthAdapter | null>(null);
function useClerkAdapter() {
  const adapter = useContext(AdapterContext);
  if (!adapter) throw new Error("Missing Clerk adapter");
  return adapter;
}

/**
 * Whether Clerk answered and said no. A 408, a 429, a 5xx, a time-out and an
 * error without a status (no signal, also where the browser believes that it
 * has one) say nothing about the session.
 */
function saysNo(error: unknown) {
  const status =
    typeof error === "object" && error !== null && "status" in error
      ? Number(error.status)
      : NaN;
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/** How long to wait before asking again for a token that did not come. */
export const TOKEN_RETRY_MS = 5_000;

/** Resolves when the app or the browser says it is online, or after `ms`. */
function online(ms?: number) {
  let done = () => {};
  const comes = new Promise<void>((resolve) => {
    const timer =
      ms === undefined ? undefined : window.setTimeout(() => done(), ms);
    done = () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    window.addEventListener("online", done);
  });
  return { comes, stop: () => done() };
}

/**
 * Clerk waits longer and longer between its own tries, up to 50 s. One that
 * was asked for before the signal came back is therefore asked for once more
 * then. `undefined`: that time has come, and `asked` is not waited for.
 */
async function unlessHung<T>(asked: Promise<T>): Promise<T | undefined> {
  const since = performance.now();
  for (;;) {
    const back = online();
    try {
      const answer = await Promise.race([
        asked.then((value) => ({ value })),
        back.comes,
      ]);
      if (answer) return answer.value;
    } finally {
      back.stop();
    }
    if (performance.now() - since >= HUNG_MS) return undefined;
  }
}

/** Convex may ask again while its last question waits: that is one question. */
function oneQuestion() {
  let running: { fresh: boolean; token: Promise<string | null> } | undefined;
  return (fresh: boolean, ask: (fresh: boolean) => Promise<string | null>) => {
    if (running && (running.fresh || !fresh)) return running.token;
    const mine = {
      fresh,
      token: ask(fresh).finally(() => {
        if (running === mine) running = undefined;
      }),
    };
    running = mine;
    return mine.token;
  };
}

// React Strict Mode replays effect setup on the same client. Close it only
// when its last owner really unmounts, after the auth effects unsubscribe.
// Its query keep-alive lives and ends with it: a new Clerk user or
// organization remounts this client, so no warm result crosses identities.
// No `expectAuth`: it would hold this client's requests until a first token
// that a signed-out session never sends. Reads already wait for
// `useConvexAuth`, and `setAuth` pauses the socket before a newly signed-in
// tree subscribes, so nothing runs signed out and then again signed in.
function useOwnedClient(url: string) {
  const [owned] = useState(() => {
    const socket = returningSocket();
    const client = new ConvexReactClient(
      url,
      socket ? { webSocketConstructor: socket } : {},
    );
    return { client, keepAlive: new QueryKeepAlive(client) };
  });
  const lease = useRef({ version: 0 });
  useEffect(() => {
    const counter = lease.current;
    const owner = ++counter.version;
    return () =>
      queueMicrotask(() => {
        if (counter.version !== owner) return;
        owned.keepAlive.dispose();
        void owned.client.close();
      });
  }, [owned]);
  return owned;
}

function RecoveryEvents({ retry }: { retry: (() => void) | undefined }) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const budget = useRef({ attempts: 0, last: -Infinity });
  const returnedWhileLoading = useRef(false);
  useLayoutEffect(() => {
    if (isAuthenticated || !retry) {
      budget.current = { attempts: 0, last: -Infinity };
      returnedWhileLoading.current = false;
      return;
    }
    const returned = () => {
      const now = Date.now();
      if (
        !navigator.onLine ||
        document.visibilityState !== "visible" ||
        budget.current.attempts >= 3 ||
        now - budget.current.last < 5000
      )
        return;
      if (isLoading) {
        returnedWhileLoading.current = true;
        return;
      }
      budget.current = { attempts: budget.current.attempts + 1, last: now };
      retry();
    };
    if (!isLoading && returnedWhileLoading.current) {
      returnedWhileLoading.current = false;
      returned();
    }
    window.addEventListener("online", returned);
    document.addEventListener("visibilitychange", returned);
    return () => {
      window.removeEventListener("online", returned);
      document.removeEventListener("visibilitychange", returned);
    };
  }, [isAuthenticated, isLoading, retry]);
  return null;
}

function SessionClient({
  url,
  children,
}: {
  url: string;
  children: ReactNode;
}) {
  const { client, keepAlive } = useOwnedClient(url);
  const clerk = useClerk();
  const { isLoaded, isSignedIn, sessionId, orgId, orgRole, sessionClaims } =
    useAuth();
  const [generation, setGeneration] = useState(0);
  const retry = useCallback(() => setGeneration((n) => n + 1), []);
  const builtInToken = sessionClaims?.aud === "convex";
  // Whether this session has had a token, so a page may be open behind it.
  const opened = useRef(false);
  const adapter = useMemo<AuthAdapter>(
    () => {
      async function ask(skipCache: boolean) {
        const session = clerk.session;
        const current = () =>
          !!session &&
          session.id === sessionId &&
          clerk.session?.id === sessionId &&
          (clerk.organization?.id ?? null) === (orgId ?? null);
        if (!session || !current()) return null;
        for (;;) {
          try {
            const asked = session.getToken({
              ...(orgId ? { organizationId: orgId } : {}),
              ...(builtInToken ? {} : { template: "convex" }),
              skipCache,
            });
            const token = await (opened.current ? unlessHung(asked) : asked);
            if (!current()) return null;
            if (token === undefined) continue;
            if (token) opened.current = true;
            return token;
          } catch (error) {
            // A token lives for a minute. Without a signal no new one comes, and
            // that says nothing about the session: an open page stays open, and
            // the token is asked for again. Only a clear no ends it.
            if (!opened.current || saysNo(error)) return null;
            await online(TOKEN_RETRY_MS).comes;
            if (!current()) return null;
          }
        }
      }
      const askOnce = oneQuestion();
      return {
        isLoading: !isLoaded,
        isAuthenticated: !!isSignedIn,
        fetchAccessToken: ({ forceRefreshToken }) =>
          askOnce(forceRefreshToken || generation > 0, ask),
      };
    },
    // Changing the Clerk role must re-register the token fetcher.
    // oxlint-disable-next-line react/exhaustive-deps
    [
      isLoaded,
      isSignedIn,
      sessionId,
      orgId,
      orgRole,
      clerk,
      builtInToken,
      generation,
    ],
  );
  const recovery =
    isLoaded && isSignedIn && sessionId && orgId ? retry : undefined;
  return (
    <AdapterContext.Provider value={adapter}>
      <ConvexProviderWithAuth client={client} useAuth={useClerkAdapter}>
        <RecoveryEvents retry={recovery} />
        <RetryContext.Provider value={recovery}>
          <QueryKeepAliveContext.Provider value={keepAlive}>
            {children}
          </QueryKeepAliveContext.Provider>
        </RetryContext.Provider>
      </ConvexProviderWithAuth>
    </AdapterContext.Provider>
  );
}

function ScopedClient({ url, children }: { url: string; children: ReactNode }) {
  const { isLoaded, sessionId, userId, orgId } = useAuth();
  const resolvedIdentity = isLoaded
    ? JSON.stringify([sessionId ?? null, userId ?? null, orgId ?? null])
    : null;
  const [scope, setScope] = useState<{
    readonly url: string;
    readonly identity: string | null;
    readonly generation: number;
  }>(() => ({
    url,
    identity: resolvedIdentity,
    generation: 0,
  }));

  let nextScope = scope;
  if (scope.url !== url) {
    nextScope = {
      url,
      identity: resolvedIdentity,
      generation: scope.generation + 1,
    };
  } else if (resolvedIdentity !== null && scope.identity !== resolvedIdentity) {
    nextScope = {
      url,
      identity: resolvedIdentity,
      // Adopt the first loaded identity on the warming client without remounting;
      // rotate only when switching away from a previously resolved identity.
      generation:
        scope.identity === null ? scope.generation : scope.generation + 1,
    };
  }

  if (nextScope !== scope) setScope(nextScope);

  return (
    <SessionClient key={`${nextScope.url}:${nextScope.generation}`} url={url}>
      {children}
    </SessionClient>
  );
}

function AnonymousClient({
  url,
  children,
}: {
  url: string;
  children: ReactNode;
}) {
  const { client, keepAlive } = useOwnedClient(url);
  return (
    <ConvexProvider client={client}>
      <QueryKeepAliveContext.Provider value={keepAlive}>
        {children}
      </QueryKeepAliveContext.Provider>
    </ConvexProvider>
  );
}

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  const { convexUrl, identityConfigured } = useAppEnvironment();
  if (!convexUrl) return <>{children}</>;
  return identityConfigured ? (
    <ScopedClient url={convexUrl}>{children}</ScopedClient>
  ) : (
    <AnonymousClient key={convexUrl} url={convexUrl}>
      {children}
    </AnonymousClient>
  );
}
