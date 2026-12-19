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
    const client = new ConvexReactClient(url);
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
  const adapter = useMemo<AuthAdapter>(
    () => ({
      isLoading: !isLoaded,
      isAuthenticated: !!isSignedIn,
      async fetchAccessToken({ forceRefreshToken }) {
        const session = clerk.session;
        const current = () =>
          !!session &&
          session.id === sessionId &&
          clerk.session?.id === sessionId &&
          (clerk.organization?.id ?? null) === (orgId ?? null);
        if (!session || !current()) return null;
        try {
          const token = await session.getToken({
            ...(orgId ? { organizationId: orgId } : {}),
            ...(builtInToken ? {} : { template: "convex" }),
            skipCache: forceRefreshToken || generation > 0,
          });
          return current() ? token : null;
        } catch {
          return null;
        }
      },
    }),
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
