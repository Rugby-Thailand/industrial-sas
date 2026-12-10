"use client";

import { useAuth } from "@clerk/nextjs";
import { Fragment, type ReactNode } from "react";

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
