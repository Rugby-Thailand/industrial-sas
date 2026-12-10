"use client";

import { useAuth } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { Fragment, type ReactNode } from "react";

import { api } from "../../../convex/_generated/api";
import { NAVIGATION_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import {
  useActionChecker,
  useEffectiveGrants,
} from "@/components/providers/EffectiveGrantsContext";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";

/**
 * Customers are organization records. Once the member is signed in, the
 * customer queries authorize themselves, so the page depends on sign-in
 * alone: a pending, refused or failing warehouse workspace read never holds
 * it back or unmounts an open form. Before sign-in settles the page keeps
 * its header (`frame`).
 */
export function CustomerGate({
  frame,
  loadingLabel,
  children,
}: {
  readonly frame?: ReactNode;
  readonly loadingLabel: string;
  readonly children: ReactNode;
}) {
  const { authenticated, readiness } = useWorkspace();
  if (authenticated) return <>{children}</>;
  return (
    <>
      {frame}
      <LedgerPanelStatus
        state={
          readiness.kind === "READY_TO_QUERY" ? { kind: "LOADING" } : readiness
        }
        label={loadingLabel}
      />
    </>
  );
}

export function CustomerWriteSession({
  children,
}: {
  readonly children: ReactNode;
}) {
  const { sessionId, userId, orgId } = useAuth();
  return (
    <Fragment key={JSON.stringify([sessionId, userId, orgId])}>
      {children}
    </Fragment>
  );
}

/**
 * Granular display affordances for Customers (E3.2).
 * Reads `EffectiveGrantsProvider` when available; otherwise falls back to the
 * legacy `customers.catalogue.viewer` query so legacy callers and existing
 * tests keep identical behavior (E7.4). Every write is still authorized on the
 * server.
 */
export function useCustomerAccess(): {
  readonly ready: boolean;
  readonly canRead: boolean;
  readonly canCreate: boolean;
  readonly canUpdate: boolean;
  readonly canArchive: boolean;
  /** Compatibility alias reflecting `canUpdate`. */
  readonly canManage: boolean;
  /** True when effective grants came from `EffectiveGrantsProvider`. */
  readonly fromEffectiveGrants: boolean;
} {
  const effective = useEffectiveGrants();
  const outcome = useQuery(api.customers.catalogue.viewer, {});
  const legacyCanManage = outcome?.ok === true && outcome.value.canManage;
  const legacyGrantedCodes =
    outcome?.ok === true
      ? [
          NAVIGATION_PERMISSION.customers,
          ...(legacyCanManage ? [NAVIGATION_PERMISSION.customerManage] : []),
        ]
      : [];
  const can = useActionChecker({
    permissionMode: "legacy",
    grantedCodes: legacyGrantedCodes,
  });
  const fromEffectiveGrants = effective?.ready === true;
  const ready = fromEffectiveGrants || outcome !== undefined;
  const canRead = ready && can("customers", "read");
  const canCreate = ready && can("customers", "create");
  const canUpdate = ready && can("customers", "update");
  const canArchive = ready && can("customers", "archive");
  return {
    ready,
    canRead,
    canCreate,
    canUpdate,
    canArchive,
    canManage: canUpdate,
    fromEffectiveGrants,
  };
}
