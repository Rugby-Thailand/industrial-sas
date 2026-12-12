import { act } from "@testing-library/react";
import { beforeEach, vi } from "vitest";
import {
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import type * as ClerkModule from "@clerk/nextjs";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { getFunctionName } from "convex/server";
import { getTestMutation } from "./convex-mutation";
import {
  finishedGoodsWorkspace,
  querySuccess,
  queryDenied,
} from "./finished-goods-ui";

type Args = Record<string, unknown>;
const navigation = vi.hoisted(() => ({
  push: vi.fn<(href: string) => void>(),
  replace: vi.fn<(href: string) => void>(),
}));
/** The app router the dashboard sees: `push` records where a link led. */
export const router = navigation;
function queryState() {
  return {
    answers: {} as Record<string, (args: Args) => unknown>,
    calls: [] as { name: string; args: Args }[],
    denied: new Set<string>(),
    warehouseId: "warehouse-a",
    permissions: finishedGoodsWorkspace.navigationPermissions,
    revision: 0,
  };
}
export const server = queryState();
beforeEach(() => {
  Object.assign(server, queryState());
  router.push.mockClear();
  router.replace.mockClear();
});

export const lastArgs = (name: string) =>
  server.calls
    .slice()
    .reverse()
    .find((call) => call.name === name)?.args;

// A successful mutation publishes the next query snapshot before it resolves.
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishQueries() {
  server.revision++;
  for (const listener of listeners) listener();
}

vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useConvex: () => ({ query: vi.fn(), action: vi.fn() }),
  useQuery(
    ref: Parameters<typeof getFunctionName>[0],
    args: Args | "skip" = {},
  ) {
    useSyncExternalStore(subscribe, () => server.revision);
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    server.calls.push({ name, args });
    if (server.denied.has(name)) return queryDenied("request-1");
    const answer = server.answers[name];
    return answer ? querySuccess(answer(args)) : undefined;
  },
}));
vi.mock("@clerk/nextjs", async (original) => ({
  ...(await original<typeof ClerkModule>()),
  useAuth: () => ({ isLoaded: true, userId: "user-a" }),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => ({
    ...finishedGoodsWorkspace,
    navigationPermissions: server.permissions,
  }),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children(server.warehouseId),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({
    back: () => window.history.back(),
    push: navigation.push,
    replace: navigation.replace,
  }),
}));

export async function nativeBack() {
  await act(async () => {
    history.back();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
}

/** 10:00 on 12 December 2026 in Bangkok. */
export const NOW = Date.UTC(2026, 11, 12, 3);
// IDs in the shape Convex gives them.
export const SIAM = "k57a1siamsteel000000000000000001";
export const EASTERN = "k57a1easternwire00000000000000002";
/** Shaped like an ID, but not a customer the backend knows. */
export const GONE = "k57a1deletedcustomer0000000000003";
export const READ = "finishedGoods.dashboard.read";
export const quality = (extra: Record<string, unknown> = {}) => ({
  ok: true,
  unappliedFilters: [],
  jobs: {
    total: 50,
    dates: { readable: 48, unreadable: 1, missing: 0, notRead: 1 },
    located: 40,
    aiRead: 20,
    aiAccepted: 19,
  },
  pallets: { total: 30, measured: 30 },
  ...extra,
});
