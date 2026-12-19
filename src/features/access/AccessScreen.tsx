"use client";

import { useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useCallback, useId, useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { readDenialReason } from "@/lib/authorization/refusalMessage";
import { ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";

import { AccessApprovalsTab } from "./AccessApprovalsTab";
import { AccessHistoryTab } from "./AccessHistoryTab";
import { AccessMembersTab } from "./AccessMembersTab";
import { AccessRolesTab } from "./AccessRolesTab";

type AccessTabKey = "roles" | "members" | "approvals" | "history";

const TABS: readonly AccessTabKey[] = [
  "roles",
  "members",
  "approvals",
  "history",
];
const access = api.authorization.roles;

/** The value of a read the member may make, else undefined. */
const valueOf = <Value,>(
  outcome:
    { readonly ok: true; readonly value: Value } | { ok: false } | undefined,
) => (outcome?.ok ? outcome.value : undefined);

export interface AccessScreenProps {
  /** Optional initial active tab. Defaults to `"roles"`. */
  readonly initialTab?: AccessTabKey | undefined;
}

/**
 * Organization-scoped Access administration screen (`/access`) with 4 tabs:
 * Roles, Members, Approvals and History (Q1, E2.1–E2.3, E6.1).
 */
export function AccessScreen({ initialTab = "roles" }: AccessScreenProps = {}) {
  const t = useTranslations("Access");
  const formatRefusal = useRefusalFormatter();
  const tabBaseId = useId();
  const [activeTab, setActiveTab] = useState<AccessTabKey>(initialTab);
  const guardTransitionRef = useRef<((action: () => void) => void) | null>(
    null,
  );

  const grantsOutcome = useQuery(access.getMyEffectiveGrants, {});
  const rolesOutcome = useQuery(access.listRoles, {});
  const grants = valueOf(grantsOutcome);
  const roles = valueOf(rolesOutcome)?.roles ?? [];
  const members = valueOf(useQuery(access.listMembers, {}))?.members ?? [];
  const pendingApprovals =
    valueOf(useQuery(access.listPendingApprovals, {}))?.approvals ?? [];
  const history = valueOf(useQuery(access.listAccessHistory, {}))?.events ?? [];
  const denial = [rolesOutcome, grantsOutcome].find(
    (outcome) => outcome?.ok === false,
  );

  const registerGuardTransition = useCallback(
    (requestTransition: (action: () => void) => void) => {
      guardTransitionRef.current = requestTransition;
    },
    [],
  );

  const handleTabSelect = (nextTab: AccessTabKey) => {
    if (nextTab === activeTab) return;
    const transition = guardTransitionRef.current;
    if (transition) {
      transition(() => setActiveTab(nextTab));
    } else {
      setActiveTab(nextTab);
    }
  };

  const canManage = grants?.canManageAccess ?? false;
  const singleAdminOrg = valueOf(rolesOutcome)?.singleAdminOrg ?? false;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        helpText={t("summary")}
        backFallbackHref={ROUTES.dashboard}
      />

      {denial?.ok === false ? (
        <Notice
          tone="danger"
          role="alert"
          title={t("common.deniedTitle")}
          body={formatRefusal({
            reason: readDenialReason(denial.denial),
            requestId: denial.requestId,
          })}
          testId="access-screen-denied"
        />
      ) : grantsOutcome === undefined || rolesOutcome === undefined ? (
        <Notice
          tone="neutral"
          role="status"
          title={t("common.loading")}
          testId="access-screen-loading"
        />
      ) : (
        <div className="space-y-5">
          <div
            role="tablist"
            aria-label={t("title")}
            className="flex flex-wrap gap-1 border-b border-border pb-2"
          >
            {TABS.map((tab) => {
              const selected = activeTab === tab;
              const tabId = `${tabBaseId}-tab-${tab}`;
              const panelId = `${tabBaseId}-panel-${tab}`;
              return (
                <button
                  key={tab}
                  id={tabId}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={panelId}
                  onClick={() => handleTabSelect(tab)}
                  className={cn(
                    "inline-flex min-h-touch items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium focus-ring transition-colors",
                    selected
                      ? "bg-primary text-primary-foreground"
                      : "hover:bg-surface-muted text-muted hover:text-text",
                  )}
                >
                  <span>{t(`tabs.${tab}`)}</span>
                  {tab === "approvals" && pendingApprovals.length > 0 ? (
                    <StatusBadge
                      tone={selected ? "neutral" : "pending"}
                      label={String(pendingApprovals.length)}
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          <div
            id={`${tabBaseId}-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`${tabBaseId}-tab-${activeTab}`}
          >
            {activeTab === "roles" ? (
              <AccessRolesTab
                staffLineEnabled={
                  valueOf(rolesOutcome)?.staffLineEnabled ?? false
                }
                roles={roles}
                singleAdminOrg={singleAdminOrg}
                canManage={canManage}
                onRegisterGuardTransition={registerGuardTransition}
              />
            ) : null}

            {activeTab === "members" ? (
              <AccessMembersTab
                members={members}
                roles={roles}
                singleAdminOrg={singleAdminOrg}
                canManage={canManage}
              />
            ) : null}

            {activeTab === "approvals" ? (
              <AccessApprovalsTab
                approvals={pendingApprovals}
                canManage={canManage}
              />
            ) : null}

            {activeTab === "history" ? (
              <AccessHistoryTab history={history} />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
