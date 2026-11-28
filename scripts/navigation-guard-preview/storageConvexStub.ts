"use client";

import {
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
} from "react";
import { getFunctionName } from "convex/server";
import { fixtureBuilding, fixtureFloors } from "./storageFixtureData";
import {
  applyMeasurementDefault,
  managedBatch,
  readMeasureState,
  subscribeMeasure,
} from "./batchMeasureServer";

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
const defaultAvailableKeys = [
  "planner.storageLayouts",
  "planner.jobScan",
  "hr.notifications",
] satisfies QuickMenuKey[];
// A test may seed extra grants (e.g. a top-level menu row for direct pinning)
// for its own tab; the default fixture keeps the keys above.
const extraKeysKey = "navigation-fixture-home-extra-keys";
function readExtraKeys() {
  return sessionStorage.getItem(extraKeysKey) ?? "[]";
}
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

export function useAction() {
  return async () => {
    throw new Error("Fixture actions are disabled");
  };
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
  const synthetic = useContext(PackingReadFixtureContext);
  return useMemo(
    () => ({
      ...client,
      query: async (reference: Reference, args: unknown) => {
        const value = synthetic?.(getFunctionName(reference), args);
        if (value !== undefined) return value;
        return client.query();
      },
    }),
    [synthetic],
  );
}

export function useMutation(reference: Reference) {
  const synthetic = useContext(PackingReadFixtureContext);
  const name = getFunctionName(reference);
  if (name === "finishedGoods/scanning:confirmScanAssignment") {
    return async (args: unknown) => {
      const result = synthetic?.(name, args);
      if (result === undefined)
        throw new Error("Assignment fixture writes are disabled");
      return result;
    };
  }
  if (name === "hr/notifications:markOne") {
    return async (args: unknown) => {
      const result = synthetic?.(name, args);
      if (result === undefined)
        throw new Error("Notification fixture writes are disabled");
      return result;
    };
  }
  if (name === "customers/writes:createCustomer") {
    return async (args: unknown) => {
      const response = await fetch("/fixture-save?write=create-customer", {
        method: "POST",
        body: JSON.stringify(args),
      });
      if (!response.ok) throw new Error("Fixture create failed");
      // A test may answer with a refusal; the default route saves.
      const answer = (await response.json()) as {
        readonly refusal?: Record<string, unknown>;
      };
      if (answer.refusal)
        return { ok: true, value: { ok: false, ...answer.refusal } };
      return { ok: true, value: { ok: true, customerId: "fixture-created" } };
    };
  }
  if (name === "finishedGoods/batchManagement:repackAvailable") {
    // Synthetic, in-browser only: the locked packing fixture's backend.
    return (args: unknown) => {
      const repack = (
        window as {
          __packingFixtureRepack?: (args: unknown) => Promise<unknown>;
        }
      ).__packingFixtureRepack;
      if (!repack) throw new Error("Packing fixture writes are disabled");
      return repack(args);
    };
  }
  if (name === "finishedGoods/batchManagement:applyMeasurementDefault")
    return applyMeasurementDefault;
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
export const PackingBatchFixtureContext = createContext<unknown>(undefined);
/** Optional synthetic reads for the locked-batch packing fixture. */
export const PackingReadFixtureContext = createContext<
  ((name: string, args: unknown) => unknown) | undefined
>(undefined);
const catalogueReads = {
  "customers/catalogue:viewer": loaded({ canManage: true }),
  "storageLayouts/catalogue:listStorageBuildingsPage": loaded({
    status: "ready",
    page: [fixtureBuilding],
    isDone: true,
    continueCursor: "",
  }),
  "storageLayouts/catalogue:buildingOccupancy": loaded({
    ...fixtureBuilding,
    blocked: false,
  }),
  "storageLayouts/catalogue:buildingStatusControl": loaded({
    status: fixtureBuilding.status,
    version: fixtureBuilding.version,
    blocked: false,
  }),
  "storageLayouts/catalogue:getStorageBuildingLayout": loaded({
    found: true,
    building: fixtureBuilding,
    floors: fixtureFloors,
  }),
  "storageLayouts/catalogue:getStorageBuildingInventory": loaded({
    found: true,
    zones: [],
  }),
  "storageLayouts/catalogue:buildingOccupancyBatch": loaded({
    status: "ready",
    buildings: {
      [fixtureBuilding.buildingId]: { ...fixtureBuilding, blocked: false },
    },
  }),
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

const similarCustomers = loaded(
  Array.from({ length: 4 }, (_, index) => ({
    customerId: `fixture-customer-${index}`,
    name: `บริษัท Acme ${index + 1}`,
    code: `C-000${index + 1}`,
    status: "ACTIVE",
  })),
);

export function useQueries(
  queries: Record<string, { query: Reference; args: unknown }>,
) {
  return Object.fromEntries(
    Object.entries(queries).map(([key, { query, args }]) => {
      if (getFunctionName(query) === "customers/catalogue:suggestCustomerCode")
        return [key, { ok: true, value: "C-0005" }];
      if (
        getFunctionName(query) === "customers/catalogue:findSimilarCustomers"
      ) {
        return [
          key,
          (args as { name: string }).name === "บริษัท Acme"
            ? similarCustomers
            : loaded([]),
        ];
      }
      return [key, undefined];
    }),
  );
}

/** Synthetic warehouses for the warehouse-scope fixtures (no tenant data). */
export const SCOPE_FIXTURE_WAREHOUSES = [
  { id: "fx-a", code: "FX-A", name: "Fixture A" },
  { id: "fx-b", code: "FX-B", name: "Fixture B" },
  { id: "fx-c", code: "FX-C", name: "Fixture C" },
];
const scopeCustomer = {
  _id: "fixture-scope",
  _creationTime: 1,
  customerId: "fixture-scope",
  orgId: "fixture-org",
  code: "C-0900",
  name: "Fixture Scope Customer",
  normalizedName: "fixture scope customer",
  status: "ACTIVE",
  version: 1,
  createdAt: 1,
  createdByUserId: "fixture-actor",
  updatedAt: 1,
  updatedByUserId: "fixture-actor",
};
function scopeFixtureRead(name: string, args: unknown): unknown {
  if (name === "customers/catalogue:getCustomer")
    return loaded(
      (args as { customerId?: string }).customerId === "fixture-scope"
        ? scopeCustomer
        : null,
    );
  if (name === "customers/workspace:getCustomerWorkspace") {
    const warehouseId = (args as { warehouseId?: string }).warehouseId;
    const known = SCOPE_FIXTURE_WAREHOUSES.find(({ id }) => id === warehouseId);
    return loaded({
      access: {
        canManage: false,
        canViewWarehouseData: true,
        canReview: false,
        canScan: true,
      },
      warehouses: SCOPE_FIXTURE_WAREHOUSES.map(({ id, code, name }) => ({
        warehouseId: id,
        code,
        name,
      })),
      warehousesComplete: true,
      // Only a concrete scope the member cannot open is unavailable.
      scopeAvailable: warehouseId === undefined || known !== undefined,
      latestJobs: [],
    });
  }
  return undefined;
}

export function useQuery(reference: Reference, args: unknown) {
  const packingBatch = useContext(PackingBatchFixtureContext);
  const packingRead = useContext(PackingReadFixtureContext);
  const measure = useSyncExternalStore(
    subscribeMeasure,
    readMeasureState,
    () => null,
  );
  if (args === "skip") return undefined;
  const name = getFunctionName(reference);
  if (name === "finishedGoods/batches:getBatch") return packingBatch;
  const synthetic = packingRead?.(name, args);
  if (synthetic !== undefined) return synthetic;
  if (name === "finishedGoods/batchManagement:get")
    return measure ? managedBatch(measure) : undefined;
  if (name === "finishedGoods/workflow:getPallet") return loaded(null);
  const scoped = scopeFixtureRead(name, args);
  if (scoped !== undefined) return scoped;
  return catalogueReads[name as keyof typeof catalogueReads];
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
  // Read like the preferences: the server and hydrating render see defaults.
  const extraKeys = useSyncExternalStore(subscribe, readExtraKeys, () => "[]");
  const skip = args === "skip";
  return useMemo(() => {
    if (skip) return { status: "pending" };
    switch (getFunctionName(query)) {
      case "workspace/current:readCurrent":
        return {
          status: "success",
          data: {
            ok: true,
            value: {
              organization: { id: "fixture-org", name: "Navigation fixture" },
              warehouses: SCOPE_FIXTURE_WAREHOUSES,
              navigationPermissions: [
                "masterData.warehouse.read",
                "masterData.storageLayout.read",
                "masterData.storageLayout.manage",
                "masterData.customer.read",
              ],
              complete: true,
            },
          },
        };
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
              availableKeys: [
                ...defaultAvailableKeys,
                ...(JSON.parse(extraKeys) as QuickMenuKey[]),
              ],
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
                LEAVE_SUBMITTED: 0,
                CORRECTION_SUBMITTED: 0,
              },
            } satisfies HrUnreadSummary,
          },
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
  }, [query, skip, preferences, extraKeys]);
}
