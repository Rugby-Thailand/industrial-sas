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
import { clearSignedLinksCache } from "@/hooks/useSignedLinks";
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
    /** Undefined for somebody who may read no warehouse. */
    organization: finishedGoodsWorkspace.organization,
    revision: 0,
  };
}
export const server = queryState();
beforeEach(() => {
  Object.assign(server, queryState());
  clearSignedLinksCache();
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

function readServerQuery(
  ref: Parameters<typeof getFunctionName>[0],
  args: Args = {},
) {
  const name = getFunctionName(ref);
  server.calls.push({ name, args });
  if (server.denied.has(name)) return queryDenied("request-1");
  const answer = server.answers[name];
  return answer ? querySuccess(answer(args)) : undefined;
}

const newClient = () => ({
  query(ref: Parameters<typeof getFunctionName>[0], args: Args = {}) {
    const result = readServerQuery(ref, args);
    return result === undefined
      ? new Promise(() => {})
      : Promise.resolve(result);
  },
  action: vi.fn(),
});
// Point-in-time answers are shared per client for a minute: each test, and
// each later visit within a test, starts with a new client.
let convexClient = newClient();
/** Remounts after this read the server's current answers again. */
export function laterVisit() {
  convexClient = newClient();
}
beforeEach(laterVisit);

/** Settle pending point-in-time query microtasks (including child widgets). */
export async function flushQueries() {
  for (let pass = 0; pass < 4; pass += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useAction: getTestMutation,
  useConvex: () => convexClient,
  useQuery(
    ref: Parameters<typeof getFunctionName>[0],
    args: Args | "skip" = {},
  ) {
    useSyncExternalStore(subscribe, () => server.revision);
    if (args === "skip") return undefined;
    return readServerQuery(ref, args);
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
    organization: server.organization,
    navigationPermissions: server.permissions,
  }),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children(server.warehouseId),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    children,
    prefetch: _prefetch,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean }) => (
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

/** The dashboard's today in these tests (`NOW` in Bangkok). */
export const TODAY = "2026-12-12";
export const BUILDING_A = "kd7b2buildinga000000000000000004";
/** An exact count, as the dashboard reads report one. */
export const count = (value: number) => ({ count: value, capped: false });

/** A job in stock, as the late and stock reads list one. */
export const job = (id: string, extra: Record<string, unknown> = {}) => ({
  kind: "SHEET",
  id,
  factoryOrder: `FO-${id}`,
  customerId: SIAM,
  customerName: "Siam Steel",
  partName: "Steel bracket",
  quantity: 10,
  deliveryOn: "2026-12-02",
  daysLate: 10,
  scannedOn: "2026-08-01",
  daysInStock: 133,
  buildingId: null,
  zoneId: null,
  location: "A3",
  storageFormat: "PALLET",
  ...extra,
});

/** A late job on pallets: three of its five pallets left. */
export const palletJob = (id: string, extra: Record<string, unknown> = {}) => ({
  kind: "PALLETS",
  id,
  factoryOrder: `PJ-${id}`,
  customerId: SIAM,
  customerName: "Siam Steel",
  partName: "Print box",
  quantity: 5000,
  deliveryOn: "2026-12-02",
  daysLate: 10,
  pallets: { left: 3, due: 2, all: 5 },
  ...extra,
});

/** A zone of the space map; full (3 of 7 recorded days) from 95%. */
export const zone = (
  code: string,
  pct: number,
  extra: Record<string, unknown> = {},
) => ({
  id: `zone-${code}`,
  locationId: `location-${code}`,
  buildingId: BUILDING_A,
  floorId: "floor-a",
  code,
  label: code,
  xMm: 0,
  yMm: 0,
  widthMm: 1000,
  depthMm: 1000,
  storageCondition: null,
  pct,
  held: 2,
  full: pct >= 95,
  daysFull: pct >= 95 ? 3 : 0,
  recordedDays: 7,
  ...extra,
});
