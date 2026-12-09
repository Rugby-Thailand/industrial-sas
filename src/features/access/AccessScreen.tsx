"use client";

import { useTranslations } from "next-intl";
import { useCallback, useId, useRef, useState } from "react";

import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { createActionChecker } from "@/lib/authorization/effectiveGrants";
import {
  formatAuthorizationRefusal,
  type AuthorizationRefusalMessageKey,
} from "@/lib/authorization/refusalMessage";
import { ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";

import { AccessApprovalsTab } from "./AccessApprovalsTab";
import { AccessHistoryTab } from "./AccessHistoryTab";
import { AccessMembersTab } from "./AccessMembersTab";
import { AccessRolesTab } from "./AccessRolesTab";
import { useConvexAccessDataSource } from "./accessApi";
import type {
  AccessDataSource,
  AccessRefusal,
  AccessTabKey,
} from "./accessTypes";

const TABS: readonly AccessTabKey[] = [
  "roles",
  "members",
  "approvals",
  "history",
];

export interface AccessScreenProps {
  /** Optional injected data source for tests or custom adapters. */
  readonly dataSource?: AccessDataSource | undefined;
  /** Optional initial active tab. Defaults to `"roles"`. */
  readonly initialTab?: AccessTabKey | undefined;
}

/**
 * Organization-scoped Access administration screen (`/access`) with 4 tabs:
 * Roles, Members, Approvals and History (Q1, E2.1–E2.3, E6.1).
 */
export function AccessScreen({
  dataSource: injectedDataSource,
  initialTab = "roles",
}: AccessScreenProps = {}) {
  const t = useTranslations("Access");
  const tRefusal = useTranslations("AuthorizationRefusal");
  const tabBaseId = useId();
  const [activeTab, setActiveTab] = useState<AccessTabKey>(initialTab);
  const guardTransitionRef = useRef<((action: () => void) => void) | null>(
    null,
  );

  const liveDataSource = useConvexAccessDataSource(
    injectedDataSource === undefined,
  );
  const dataSource = injectedDataSource ?? liveDataSource;

  const formatRefusal = useCallback(
    (refusal: AccessRefusal) =>
      formatAuthorizationRefusal({
        reason: refusal.reason,
        requestId: refusal.requestId,
        actionLabel: refusal.actionLabel,
        featureLabel: refusal.featureLabel,
        t: (key: AuthorizationRefusalMessageKey, values) =>
          (
            tRefusal as (
              k: AuthorizationRefusalMessageKey,
              v?: Record<string, string>,
            ) => string
          )(key, values),
      }),
    [tRefusal],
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

  const grants = dataSource.effectiveGrants;
  const checker = createActionChecker({
    permissionMode: grants?.permissionMode ?? "granular",
    grantedCodes: grants?.grantedCodes ?? [],
    switchedOffKeys: grants?.switchedOffKeys ?? [],
  });
  const canManage = checker("accessAdministration", "update");
  const singleAdminOrg = grants?.singleAdminOrg ?? false;
  const switchedOffKeys = grants?.switchedOffKeys ?? [];
  const roles = dataSource.roles ?? [];
  const members = dataSource.members ?? [];
  const pendingApprovals = dataSource.pendingApprovals ?? [];
  const history = dataSource.history ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        summary={t("summary")}
        backFallbackHref={ROUTES.dashboard}
      />

      {dataSource.denied ? (
        <Notice
          tone="danger"
          role="alert"
          title={t("common.deniedTitle")}
          body={formatRefusal(dataSource.denied)}
          testId="access-screen-denied"
        />
      ) : dataSource.loading ? (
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
                roles={roles}
                switchedOffKeys={switchedOffKeys}
                singleAdminOrg={singleAdminOrg}
                canManage={canManage}
                dataSource={dataSource}
                formatRefusal={formatRefusal}
                onRegisterGuardTransition={registerGuardTransition}
              />
            ) : null}

            {activeTab === "members" ? (
              <AccessMembersTab
                members={members}
                roles={roles}
                singleAdminOrg={singleAdminOrg}
                canManage={canManage}
                dataSource={dataSource}
                formatRefusal={formatRefusal}
              />
            ) : null}

            {activeTab === "approvals" ? (
              <AccessApprovalsTab
                approvals={pendingApprovals}
                canManage={canManage}
                {...(dataSource.timezone
                  ? { timezone: dataSource.timezone }
                  : {})}
                dataSource={dataSource}
                formatRefusal={formatRefusal}
              />
            ) : null}

            {activeTab === "history" ? (
              <AccessHistoryTab
                history={history}
                {...(dataSource.timezone
                  ? { timezone: dataSource.timezone }
                  : {})}
              />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
