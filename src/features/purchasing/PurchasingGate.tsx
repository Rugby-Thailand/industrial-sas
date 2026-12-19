"use client";

import { useAuth } from "@clerk/nextjs";
import { useQuery_experimental } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { api } from "../../../convex/_generated/api";
import {
  PROCUREMENT_ENTRY_PERMISSION_CODES,
  PROCUREMENT_PERMISSION,
} from "../../../convex/model/authorization/navigationPermissions";
import { Notice } from "@/components/ui/Notice";
import { RetainOnRefresh } from "@/components/providers/RetainOnRefresh";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";

/**
 * Purchasing is organization-scoped: once the member is signed in, its own
 * queries authorize the module (entitlement and grants), so no selected
 * warehouse or warehouse read ever holds the page back.
 */
export function usePurchasingAccess(authenticated: boolean) {
  const state = useQuery_experimental({
    query: api.procurement.requests.access,
    args: authenticated ? {} : "skip",
  });
  if (state.status === "error") return null;
  return state.status === "success" ? state.data : undefined;
}

/**
 * Storage scope for a command's unanswered request IDs: one organization,
 * one member and one record, so a reload replays only that member's own
 * write. Undefined until the member is known, which keeps IDs in memory.
 */
export function useMemberScope(...parts: readonly (string | undefined)[]) {
  const { userId, orgId } = useAuth();
  return userId
    ? [orgId ?? "", userId, ...parts.filter(Boolean)].join(":")
    : undefined;
}

export function PurchasingGate({
  children,
  requesterOnly = false,
}: {
  readonly children:
    ReactNode | ((permissions: readonly string[]) => ReactNode);
  readonly requesterOnly?: boolean;
}) {
  const t = useTranslations("Purchasing");
  const { authenticated, readiness } = useWorkspace();
  const access = usePurchasingAccess(authenticated);
  const pending = access === undefined && authenticated;
  const loading = (
    <LedgerPanelStatus
      state={
        authenticated || readiness.kind === "READY_TO_QUERY"
          ? { kind: "LOADING" }
          : readiness
      }
      label={t("loading")}
    />
  );
  if (!authenticated) return loading;
  const allowed =
    access?.ok &&
    (requesterOnly
      ? access.value.permissions.includes(PROCUREMENT_PERMISSION.requestOwn)
      : access.value.permissions.some((code) =>
          (PROCUREMENT_ENTRY_PERMISSION_CODES as readonly string[]).includes(
            code,
          ),
        ));
  return (
    <RetainOnRefresh waiting={pending} fallback={loading}>
      {allowed ? (
        typeof children === "function" ? (
          children(access.value.permissions)
        ) : (
          children
        )
      ) : (
        <Notice
          tone="muted"
          title={t("noAccessTitle")}
          body={t("noAccessBody")}
          testId="purchasing-no-access"
        />
      )}
    </RetainOnRefresh>
  );
}
