"use client";

import { useConvexAuth } from "convex/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { clearSignedLinksCache } from "@/hooks/useSignedLinks";

import { failureCodeOf, type LedgerPanelState } from "@/lib/convex/ledgerState";
import {
  readStoredWarehouse,
  serverWarehouseSnapshot,
  subscribeWarehouse,
  writeStoredWarehouse,
} from "@/lib/workspace/warehouseStore";
import {
  resolveWorkspace,
  type OrganizationSummary,
  type WarehouseOption,
} from "@/lib/workspace/workspace";

import { useShellSection } from "./shellBootstrap";

export interface WorkspaceContextValue {
  readonly readiness:
    | Exclude<LedgerPanelState<never>, { kind: "READY" }>
    | { readonly kind: "READY_TO_QUERY" };
  readonly organization: OrganizationSummary | undefined;
  readonly warehouses: readonly WarehouseOption[];
  readonly selectedWarehouseId: string | undefined;
  /**
   * The warehouse a warehouse-scoped read may subscribe with: this tab's
   * stored choice while the workspace read is pending, then the confirmed
   * `selectedWarehouseId`. Starting early saves a round trip on a cold open;
   * the server still authorizes every read. Render nothing from such a read
   * until `readiness` is READY_TO_QUERY and its warehouse is the selected one.
   */
  readonly queryWarehouseId: string | undefined;
  readonly selectable: boolean;
  readonly complete: boolean;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly denied: boolean;
  readonly navigationPermissions: readonly string[];
  readonly permissionsReady: boolean;
  /**
   * The member is signed in to a configured backend. True even when the
   * warehouse workspace read is pending, refused or failing: organization
   * pages that authorize their own queries gate on this, not on readiness.
   */
  readonly authenticated: boolean;
  readonly retryRead?: () => void;
  readonly selectWarehouse: (warehouseId: string) => void;
}

const idleSelection = () => {};

const EMPTY_WORKSPACE: WorkspaceContextValue = Object.freeze({
  readiness: { kind: "BACKEND_MISSING" as const },
  organization: undefined,
  warehouses: [],
  selectedWarehouseId: undefined,
  queryWarehouseId: undefined,
  selectable: false,
  complete: true,
  loading: false,
  failed: false,
  denied: false,
  navigationPermissions: [],
  permissionsReady: false,
  authenticated: false,
  selectWarehouse: idleSelection,
});

const WorkspaceContext = createContext<WorkspaceContextValue>(EMPTY_WORKSPACE);

/** Provides setup state without mounting hooks requiring a Convex auth provider. */
export function UnavailableWorkspaceProvider({
  reason,
  children,
}: {
  readonly reason: "BACKEND_MISSING" | "SIGN_IN_REQUIRED";
  readonly children: ReactNode;
}) {
  const value = useMemo<WorkspaceContextValue>(
    () => ({ ...EMPTY_WORKSPACE, readiness: { kind: reason } }),
    [reason],
  );
  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function WorkspaceProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  // A token refresh keeps the last workspace: it is the same user and
  // organization (ConvexClientProvider remounts on a change), and Convex
  // pauses the socket and resubscribes after re-authenticating. Skipping the
  // read here would blank the whole shell through WorkspaceAccessBoundary.
  const { isAuthenticated, isLoading: isAuthenticationLoading } =
    useConvexAuth();
  const canReadWorkspace = !isAuthenticationLoading && isAuthenticated;
  const [refreshKey, setRefreshKey] = useState(0);
  const retryRead = useCallback(() => setRefreshKey((n) => n + 1), []);
  const queryState = useShellSection(
    "workspace",
    canReadWorkspace ? (refreshKey ? { refreshKey } : {}) : "skip",
  );
  const stored = useSyncExternalStore(
    subscribeWarehouse,
    readStoredWarehouse,
    serverWarehouseSnapshot,
  );
  const [selection, setSelection] = useState<{
    organizationId: string;
    stored: string | null;
    warehouseId: string;
  }>();
  const selectWarehouse = useCallback((warehouseId: string) => {
    writeStoredWarehouse(warehouseId);
  }, []);

  const value = useMemo<WorkspaceContextValue>(() => {
    const authenticated = !isAuthenticationLoading && isAuthenticated;
    if (isAuthenticationLoading) {
      return {
        ...EMPTY_WORKSPACE,
        readiness: { kind: "LOADING" },
        loading: true,
        selectWarehouse,
      };
    }
    if (!isAuthenticated) {
      return {
        ...EMPTY_WORKSPACE,
        readiness: { kind: "SIGN_IN_REQUIRED" },
        selectWarehouse,
      };
    }
    if (queryState.status === "error") {
      return {
        ...EMPTY_WORKSPACE,
        readiness: { kind: "ERROR", code: failureCodeOf(queryState.error) },
        failed: true,
        retryRead,
        authenticated,
        selectWarehouse,
      };
    }
    if (queryState.status === "pending") {
      return {
        ...EMPTY_WORKSPACE,
        readiness: { kind: "LOADING" },
        loading: true,
        queryWarehouseId: stored ?? undefined,
        authenticated,
        selectWarehouse,
      };
    }
    const outcome = queryState.data;
    if (!outcome.ok) {
      return {
        ...EMPTY_WORKSPACE,
        readiness: { kind: "DENIED", requestId: outcome.requestId },
        denied: true,
        authenticated,
        selectWarehouse,
      };
    }

    const resolved = resolveWorkspace(
      outcome.value,
      selection?.organizationId === outcome.value.organization.id &&
        selection.stored === stored
        ? selection.warehouseId
        : (stored ?? undefined),
    );
    return {
      ...resolved,
      queryWarehouseId: resolved.selectedWarehouseId,
      readiness: { kind: "READY_TO_QUERY" },
      loading: false,
      failed: false,
      denied: false,
      permissionsReady: true,
      authenticated,
      selectWarehouse,
    };
  }, [
    isAuthenticated,
    isAuthenticationLoading,
    queryState,
    retryRead,
    selectWarehouse,
    selection,
    stored,
  ]);

  // Retain the authorized fallback before children see a growing warehouse list.
  // An accepted storage change still goes through the existing departure guard.
  if (
    value.organization &&
    value.selectedWarehouseId &&
    (selection?.organizationId !== value.organization.id ||
      selection.stored !== stored ||
      selection.warehouseId !== value.selectedWarehouseId)
  ) {
    setSelection({
      organizationId: value.organization.id,
      stored,
      warehouseId: value.selectedWarehouseId,
    });
  }

  // Clear cached private signed URLs on sign-out or organization switch so a
  // shared browser never retains the prior session's links.
  const isSignedIn = value.authenticated;
  const activeOrgId = value.organization?.id;
  useEffect(() => {
    if (!isSignedIn) clearSignedLinksCache();
    return () => {
      clearSignedLinksCache();
    };
  }, [isSignedIn, activeOrgId]);

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  return useContext(WorkspaceContext);
}
