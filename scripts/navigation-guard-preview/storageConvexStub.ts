"use client";

import { useMemo, useSyncExternalStore } from "react";
import { getFunctionName } from "convex/server";
import type { RequestForQueries } from "convex/react";
import type { RefValue } from "@/lib/convex/clientRef";
import type { storageLayoutRefs } from "@/lib/convex/storageLayoutApi";
import { fixtureBuilding } from "./storageFixtureData";

import type {
  HrUnreadSummary,
  QuickMenuCurrent,
  QuickMenuKey,
  QuickMenuSaveResult,
} from "../../convex/model/home/quickMenu";

type Reference = Parameters<typeof getFunctionName>[0];
type FixturePreferences = Pick<QuickMenuCurrent, "pinnedKeys" | "version">;
const scope = {
  clerkOrgId: "fixture-clerk-org",
  clerkUserId: "fixture-clerk-user",
};
const availableKeys = [
  "planner.storageLayouts",
  "planner.jobScan",
  "hr.notifications",
] satisfies QuickMenuKey[];
const preferenceKey = "navigation-fixture-home-preferences";
const preferenceChanged = "navigation-fixture-home-preferences-change";
const initialPreferences = JSON.stringify({
  version: 0,
  pinnedKeys: ["planner.storageLayouts", "hr.notifications"],
} satisfies FixturePreferences);

function readPreferences() {
  return sessionStorage.getItem(preferenceKey) ?? initialPreferences;
}

function subscribe(listener: () => void) {
  window.addEventListener(preferenceChanged, listener);
  return () => window.removeEventListener(preferenceChanged, listener);
}

export function useConvexAuth() {
  return { isAuthenticated: true, isLoading: false };
}

const client = {
  connectionState: () => ({ isWebSocketConnected: true }),
  subscribeToConnectionState: () => () => {},
  query: async () => {
    throw new Error("This fixture does not support imperative queries");
  },
};

export function useConvex() {
  return client;
}

const blockedFinishedGoodsCommand = async () => {
  throw new Error("Finished Goods fixture commands are disabled");
};

export function useAction() {
  return blockedFinishedGoodsCommand;
}

export function useMutation(reference: Reference) {
  const name = getFunctionName(reference);
  if (name.startsWith("finishedGoods/")) {
    return Object.assign(blockedFinishedGoodsCommand, {
      withOptimisticUpdate: () => blockedFinishedGoodsCommand,
    });
  }
  if (name === "storageLayouts/writes:activateStorageBuilding") {
    return async (args: unknown) => {
      const response = await fetch("/fixture-save?write=activate-building", {
        method: "POST",
        body: JSON.stringify(args),
      });
      if (!response.ok) throw new Error("Fixture activation failed");
      return { ok: true, value: { written: true } };
    };
  }
  return async (args: {
    expectedVersion: number;
    pinnedKeys: QuickMenuKey[];
  }) => {
    if (name !== "workspace/quickMenus:save") {
      throw new Error("Storage fixture writes are disabled");
    }
    const response = await fetch("/fixture-save", { method: "POST" });
    if (!response.ok) throw new Error("Fixture save failed");
    const saved: FixturePreferences = {
      version: args.expectedVersion + 1,
      pinnedKeys: args.pinnedKeys,
    };
    sessionStorage.setItem(preferenceKey, JSON.stringify(saved));
    window.dispatchEvent(new Event(preferenceChanged));
    return {
      ok: true,
      value: {
        ok: true,
        replayed: false,
        documentId: "fixture-quick-menu",
        ...saved,
      } satisfies QuickMenuSaveResult,
    };
  };
}

const loaded = <T>(value: T) => ({ ok: true as const, value });
const occupancy = {
  buildingId: fixtureBuilding.buildingId,
  version: fixtureBuilding.version,
  status: fixtureBuilding.status,
  grossAreaSqMm: fixtureBuilding.grossAreaSqMm,
  usableAreaSqMm: fixtureBuilding.usableAreaSqMm,
  blocked: false,
  unmeasuredPalletCount: 0,
  measuredAreaPartial: false,
  storedFootprintAreaSqMm: 0,
  heldFootprintAreaSqMm: 0,
} satisfies RefValue<typeof storageLayoutRefs.occupancyBatch>[number];
const catalogueReads = {
  "hr/selfPeriods:list": loaded({ ok: true, items: [], isDone: true }),
  "storageLayouts/catalogue:listStorageBuildingsPage": loaded({
    status: "ready",
    page: [fixtureBuilding],
    isDone: true,
    continueCursor: "",
  }),
  "storageLayouts/catalogue:buildingOccupancy": loaded({
    ...fixtureBuilding,
    ...occupancy,
  }),
  "storageLayouts/catalogue:buildingOccupancyBatch": loaded([occupancy]),
  "storageLayouts/writes:buildingLifecycleImpact": loaded({
    found: true,
    zoneCount: 3,
    positionCount: 4,
    namedRegistrationCount: 1,
    complete: true,
    canArchive: true,
  }),
  "storageLayouts/writes:layoutReadiness": loaded({
    found: true,
    ready: true,
    version: fixtureBuilding.version,
  }),
};

function readCatalogueQuery(reference: Reference, args: unknown) {
  if (args === "skip") return undefined;
  const name = getFunctionName(reference);
  if (
    name === "storageLayouts/catalogue:listStorageBuildingsPage" &&
    typeof args === "object" &&
    args !== null &&
    "status" in args &&
    args.status !== fixtureBuilding.status
  ) {
    return loaded({
      status: "ready",
      page: [],
      isDone: true,
      continueCursor: "",
    });
  }
  return catalogueReads[name as keyof typeof catalogueReads];
}

export const useQuery = readCatalogueQuery;

export function useQueries(requests: RequestForQueries) {
  return Object.fromEntries(
    Object.entries(requests).map(([key, { query, args }]) => [
      key,
      readCatalogueQuery(query, args),
    ]),
  );
}

export function useQuery_experimental({
  query,
  args,
}: {
  readonly query: Reference;
  readonly args: unknown;
}) {
  const preferences = useSyncExternalStore(
    subscribe,
    readPreferences,
    () => initialPreferences,
  );
  const skip = args === "skip";
  return useMemo(() => {
    if (skip) return { status: "pending" };
    switch (getFunctionName(query)) {
      case "workspace/quickMenus:current":
        return {
          status: "success",
          data: {
            ok: true,
            value: {
              ...(JSON.parse(preferences) as FixturePreferences),
              actorUserId: "fixture-actor",
              clerkScope: scope,
              maxVersion: 10,
              customized: preferences !== initialPreferences,
              availableKeys,
            } satisfies QuickMenuCurrent,
          },
        };
      case "hr/notifications:unreadSummary":
        return {
          status: "success",
          data: {
            ok: true,
            value: {
              clerkScope: scope,
              total: 2,
              linked: true,
              counts: {
                ANNOUNCEMENT_PUBLISHED: 1,
                LEAVE_DECIDED: 1,
                CORRECTION_DECIDED: 0,
                PAYSLIP_PUBLISHED: 0,
              },
            } satisfies HrUnreadSummary,
          },
        };
      case "hr/self:homeStatus":
        return {
          status: "success",
          data: loaded({
            kind: "CLOCKED_IN",
            clerkScope: scope,
            employeeId: "fixture-employee",
            occurredAt: Date.UTC(2026, 11, 1, 1, 2),
            timezone: "Asia/Bangkok",
          }),
        };
      case "hr/access:display":
        return {
          status: "success",
          data: {
            ok: true,
            value: {
              organizationId: "fixture-org",
              actorUserId: "fixture-actor",
              organizationName: "Navigation fixture",
              permissions: ["hr.self.access"],
              employee: {
                id: "fixture-employee",
                code: "EMP-1",
                displayName: "Fixture employee",
              },
              timezoneSupported: true,
              offsetMinutes: 420,
              sites: [],
              sitesComplete: true,
            },
          },
        };
      default:
        return { status: "pending" };
    }
    // The stub represents Convex's stable subscription result. Callers may create
    // a fresh argument object on every render.
  }, [query, skip, preferences]);
}
