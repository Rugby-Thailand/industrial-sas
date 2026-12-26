"use client";

import { useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useCallback, useId, useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { CountBadge } from "@/components/ui/CountBadge";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { readDenialReason } from "@/lib/authorization/refusalMessage";
import { ROUTES } from "@/lib/navigation";

import { AccessApprovalsTab } from "./AccessApprovalsTab";
import { AccessHistoryTab } from "./AccessHistoryTab";
import { AccessMembersTab } from "./AccessMembersTab";
import { AccessRolesTab } from "./AccessRolesTab";
import { PayViewsSection } from "./PayViewsSection";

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
          <TabList
            id={tabBaseId}
            label={t("title")}
            value={activeTab}
            onValueChange={handleTabSelect}
            tabs={TABS.map((tab) => ({
              value: tab,
              label: t(`tabs.${tab}`),
              ...(tab === "approvals" && pendingApprovals.length > 0
                ? {
                    badge: (
                      <CountBadge
                        tone="accent"
                        count={pendingApprovals.length}
                      />
                    ),
                  }
                : {}),
            }))}
          />

          <div {...tabPanelProps(tabBaseId, activeTab)}>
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
              <div className="space-y-5">
                <AccessHistoryTab history={history} />
                <PayViewsSection />
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
