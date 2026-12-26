import { act, cleanup, waitFor } from "@testing-library/react";
import {
  startTransition,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import {
  HEAD_REQUEST_KEY,
  ROOT_SEGMENT_REQUEST_KEY,
} from "next/dist/shared/lib/segment-cache/segment-value-encoding";
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { createMutableActionQueue as CreateMutableActionQueue } from "next/dist/client/components/app-router-instance";
import type {
  AppRouterState,
  ReducerState,
} from "next/dist/client/components/router-reducer/router-reducer-types";

const route = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  locale: "en" as "en" | "th",
  mobile: true,
  auth: { userId: "user-a", orgId: "org-a" },
  aiUsageOnly: false,
  purchasing: [] as string[],
}));
export { route };

const routeEvent = "test-router-commit";
function subscribeRoute(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener(routeEvent, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(routeEvent, listener);
  };
}
function useRoutePath() {
  return useSyncExternalStore(subscribeRoute, () => window.location.pathname);
}

vi.mock("next/navigation", () => ({
  usePathname: () => useRoutePath(),
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(subscribeRoute, () => window.location.search),
    ),
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => useRoutePath().replace(/^\/(en|th)(?=\/|$)/, ""),
  useRouter: () => route,
  Link: ({
    href,
    onClick,
    prefetch: _prefetch,
    onNavigate,
    locale,
    ...props
  }: ComponentProps<"a"> & {
    prefetch?: boolean;
    locale?: string;
    onNavigate?: (event: { preventDefault: () => void }) => void;
  }) => (
    <a
      {...props}
      href={`/${locale ?? route.locale}${href}`}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        if (
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          event.button !== 0
        )
          return;
        let cancelled = false;
        onNavigate?.({
          preventDefault: () => {
            cancelled = true;
          },
        });
        if (!cancelled) route.push(href);
      }}
    />
  ),
}));
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useQuery_experimental: ({ args }: { args: unknown }) =>
    // Purchasing access and pins; the bell's counts stay loading.
    args !== "skip" &&
    route.purchasing.length > 0 &&
    !(args !== null && typeof args === "object" && "expectedClerkScope" in args)
      ? {
          status: "success",
          data: { ok: true, value: { permissions: route.purchasing } },
        }
      : { status: "pending" },
  useAction: () => vi.fn(),
  useConvex: () => ({
    query: vi.fn(),
    connectionState: () => ({
      isWebSocketConnected: true,
      hasEverConnected: true,
      connectionCount: 1,
    }),
    subscribeToConnectionState: () => () => undefined,
  }),
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({
    ...route.auth,
    getToken: async () => "test-token",
  }),
}));
vi.mock("@/components/providers/AiUsageAccessProvider", () => ({
  useAiUsageAccess: () => ({
    status: "READY",
    permissions: route.aiUsageOnly ? ["aiUsage.read"] : [],
  }),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: route.aiUsageOnly ? [] : [...HR_ADMIN_PERMISSION_CODES],
    identityKey: route.aiUsageOnly ? null : "org-a:user-a",
    organizationName: "Demo Co",
    today: "2026-10-13",
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    sites: [],
  }),
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    authenticated: route.purchasing.length > 0,
    readiness: { kind: "READY_TO_QUERY" },
    organization: route.aiUsageOnly ? null : { id: "org-a", name: "Demo Co" },
    warehouses: [{ id: "wh-1", code: "WH-1", name: "Main warehouse" }],
    selectedWarehouseId: "wh-1",
    selectable: true,
    complete: true,
    loading: false,
    failed: false,
    denied: false,
    navigationPermissions: ["masterData.storageLayout.read"],
    permissionsReady: !route.aiUsageOnly,
    selectWarehouse: vi.fn(),
  }),
}));
vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("./effective-grants")).effectiveGrantsModule(original, () =>
    route.aiUsageOnly ? [] : ["finishedGoods.scanRecords.read"],
  ),
);
vi.mock("@/components/shell/AccountButton", () => ({
  SidebarAccount: () => null,
}));
vi.mock("@/components/shell/HrLandingRedirect", () => ({
  HrLandingRedirect: () => null,
}));
vi.mock("@/components/shell/NavigationPendingIndicator", () => ({
  NavigationPendingIndicator: () => null,
}));

import { useDraftGuard } from "@/components/providers/draftGuard";
import { HR_ADMIN_PERMISSION_CODES } from "../../convex/lib/permissions";

function initialRouteTree(
  requestKey: AppRouterState["root"]["tree"]["requestKey"],
): AppRouterState["root"]["tree"] {
  const varyPath: AppRouterState["root"]["tree"]["varyPath"] = {
    __brand: "VaryPath",
    id: null,
    value: requestKey,
    isRootParam: false,
    parent: null,
  };
  return {
    requestKey,
    segment: "",
    varyPath,
    shellVaryPath: varyPath,
    refreshState: null,
    data: {
      rsc: null,
      prefetchRsc: null,
      varyParams: null,
      scrollRef: null,
      bfcacheId: 0,
    },
    slots: null,
    prefetchHints: 0,
  };
}

function initialRouterState(): AppRouterState {
  return {
    tree: ["", {}],
    root: {
      tree: initialRouteTree(ROOT_SEGMENT_REQUEST_KEY),
      head: initialRouteTree(HEAD_REQUEST_KEY),
    },
    pushRef: {
      pendingPush: false,
      mpaNavigation: false,
      preserveCustomHistoryState: false,
    },
    scrollRef: {
      scrollRef: null,
      forceScroll: false,
      hashFragment: null,
      onlyHashChange: false,
    },
    canonicalUrl: window.location.href,
    renderedSearch: "",
    nextUrl: null,
    previousNextUrl: null,
    debugInfo: null,
  };
}
// Use this installed Next version's actual queue: a RESTORE supersedes a
// pending NAVIGATE. Only fetching/rendering destination RSC is substituted.
// The standalone module imports RSC bundler aliases unavailable to Vitest.
// Evaluate its unmodified queue with only the dependencies that dispatch uses;
// the server reducer is supplied below, so no RSC runtime is needed.
const nextQueueExports: {
  createMutableActionQueue?: typeof CreateMutableActionQueue;
} = {};
runInNewContext(
  readFileSync(
    createRequire(import.meta.url).resolve(
      "next/dist/client/components/app-router-instance.js",
    ),
    "utf8",
  ),
  {
    exports: nextQueueExports,
    module: { exports: nextQueueExports },
    Promise,
    process: { env: {} },
    require: (name: string) => {
      if (name === "react") return { startTransition };
      if (name.endsWith("router-reducer-types"))
        return {
          ACTION_NAVIGATE: "navigate",
          ACTION_RESTORE: "restore",
          ACTION_REFRESH: "refresh",
          ACTION_SERVER_ACTION: "server-action",
        };
      if (name.endsWith("is-thenable"))
        return { isThenable: (value: unknown) => value instanceof Promise };
      return {};
    },
  },
);
if (!nextQueueExports.createMutableActionQueue)
  throw new Error("Installed Next queue is unavailable");
const routerQueue =
  nextQueueExports.createMutableActionQueue(initialRouterState());
let finishDestination: (() => void) | undefined;
function commitRouterState(next: ReducerState) {
  if (next instanceof Promise) {
    void next.then(commitRouterState);
    return;
  }
  if (next.pushRef.pendingPush) {
    window.history[
      next.canonicalUrl === window.location.href ? "replaceState" : "pushState"
    ]({ __NA: true }, "", next.canonicalUrl);
  }
  window.dispatchEvent(new Event(routeEvent));
}
function restoreRouter() {
  routerQueue.dispatch(
    {
      type: "restore",
      url: new URL(window.location.href),
      historyState: undefined,
    },
    commitRouterState,
  );
}
const pendingRestorations = new Set<ReturnType<typeof setTimeout>>();
function restoreAfterForegroundListeners() {
  // Browsers run a microtask checkpoint between native event listeners. Next's
  // parent effect observes popstate after the foreground subscriber has closed
  // its surface and run layout effects. jsdom dispatch is synchronous instead;
  // let those effects/microtasks finish before replaying the later Next listener.
  const timer = setTimeout(() => {
    pendingRestorations.delete(timer);
    restoreRouter();
  }, 0);
  pendingRestorations.add(timer);
}

const originalMatchMedia = window.matchMedia;
beforeEach(() => {
  route.locale = "en";
  route.mobile = true;
  route.auth = { userId: "user-a", orgId: "org-a" };
  route.aiUsageOnly = false;
  route.purchasing = [];
  window.history.replaceState(
    { __NA: true, appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?location=wh-1#scanner",
  );
  routerQueue.state = initialRouterState();
  routerQueue.pending = null;
  routerQueue.last = null;
  finishDestination = undefined;
  routerQueue.action = (state, action) => {
    if (action.type === "navigate") {
      return new Promise((resolve) => {
        finishDestination = () =>
          resolve({
            ...state,
            canonicalUrl: action.url.href,
            pushRef: { ...state.pushRef, pendingPush: true },
          });
      });
    }
    return {
      ...state,
      canonicalUrl: window.location.href,
      pushRef: { ...state.pushRef, pendingPush: false },
    };
  };
  window.addEventListener("popstate", restoreAfterForegroundListeners);
  route.push
    .mockReset()
    .mockImplementation((href: string, options?: { locale?: string }) => {
      routerQueue.dispatch(
        {
          type: "navigate",
          url: new URL(
            `/${options?.locale ?? route.locale}${href}`,
            window.location.href,
          ),
          isExternalUrl: false,
          locationSearch: window.location.search,
          navigateType: "push",
          scrollBehavior: 0,
        },
        commitRouterState,
      );
    });
  route.replace.mockReset();
  window.matchMedia = (query) => ({
    matches: query.includes("width") && route.mobile,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  });
});
afterEach(() => {
  cleanup();
  window.removeEventListener("popstate", restoreAfterForegroundListeners);
  for (const timer of pendingRestorations) clearTimeout(timer);
  pendingRestorations.clear();
  window.matchMedia = originalMatchMedia;
});

export function Destination({
  dirty = false,
  pending = false,
}: {
  dirty?: boolean;
  pending?: boolean;
}) {
  const pathname = useRoutePath();
  const [draft, setDraft] = useState(dirty ? "Keep this scan note" : "");
  useDraftGuard(draft !== "", () => setDraft(""), pending);
  return (
    <>
      <h1>{pathname}</h1>
      <input
        aria-label="Scan note"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
    </>
  );
}

export async function settleDestination() {
  // Wait on the navigation protocol, not elapsed wall time. A discarded
  // NAVIGATE never satisfies this barrier, even after its server data arrives.
  await waitFor(
    () => {
      expect(finishDestination).toBeDefined();
      expect(routerQueue.pending?.payload.type).toBe("navigate");
      expect(pendingRestorations.size).toBe(0);
      expect(
        [...new URLSearchParams(window.location.search).keys()].some((key) =>
          key.startsWith("overlay"),
        ),
      ).toBe(false);
    },
    { timeout: 3000 },
  );
  await act(async () => finishDestination?.());
}
