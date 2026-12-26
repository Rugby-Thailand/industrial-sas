"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
import { CountBadge } from "@/components/ui/CountBadge";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { ROUTES } from "@/lib/navigation";

import { AccessApprovalsTab } from "./AccessApprovalsTab";
import { valueOf, type OpenedPerson } from "./accessData";
import { AccessHistoryTab } from "./AccessHistoryTab";
import { AccessMembersTab } from "./AccessMembersTab";
import { AccessRolesTab } from "./AccessRolesTab";
import { AccessWhoTab } from "./AccessWhoTab";
import { ArchiveRoleDialog } from "./ArchiveRoleDialog";
import { MemberRolesSheet } from "./MemberRolesSheet";
import { ReadDenied } from "./ReadDenied";
import { RoleEditor } from "./RoleEditor";
import { RoleNameDialog } from "./RoleNameDialog";
import { useSignedInQuery } from "./useSignedInQuery";
import { PayViewsSection } from "./PayViewsSection";

const TABS = ["who", "roles", "members", "approvals", "history"] as const;
type AccessTabKey = (typeof TABS)[number];

const access = api.authorization.roles;
const reach = api.authorization.reach;

export interface AccessScreenProps {
  /** The tab that opens first; who can see what, unless a link says so. */
  readonly initialTab?: AccessTabKey | undefined;
}

/**
 * The Access page. It opens on its answer: who sees salaries, private
 * details and warnings, and who gives access. Roles, people, what waits and
 * the history are the tabs beside it; one role opens as a step of its own.
 */
export function AccessScreen({ initialTab = "who" }: AccessScreenProps = {}) {
  const t = useTranslations("Access");
  const tabBaseId = useId();
  const [tab, setTab] = useState<AccessTabKey>(initialTab);
  const [person, setPerson] = useState<OpenedPerson | null>(null);
  const [asked, setAsked] = useState(false);

  // Each tab reads what it shows; the count on Waiting is always there.
  const grantsOutcome = useSignedInQuery(access.getMyEffectiveGrants, {});
  const rolesOutcome = useSignedInQuery(access.listRoles, {});
  const approvalsOutcome = useSignedInQuery(access.listPendingApprovals, {});
  const holdersOutcome = useSignedInQuery(
    reach.sensitiveHolders,
    tab === "who" ? {} : "skip",
  );
  const leaversOutcome = useSignedInQuery(
    reach.leaversWithRoles,
    tab === "who" ? {} : "skip",
  );
  const historyOutcome = useSignedInQuery(
    access.listAccessHistory,
    tab === "history" ? {} : "skip",
  );

  const list = valueOf(rolesOutcome);
  const roles = list?.roles ?? [];
  const singleAdminOrg = list?.singleAdminOrg ?? false;
  const canManage = valueOf(grantsOutcome)?.canManageAccess ?? false;
  const approvals = valueOf(approvalsOutcome)?.approvals ?? [];
  const holders = valueOf(holdersOutcome)?.areas;
  const history = valueOf(historyOutcome)?.events;
  const shown = {
    who: [holdersOutcome],
    roles: [],
    members: [],
    approvals: [approvalsOutcome],
    history: [historyOutcome],
  }[tab];
  const outcomes = [rolesOutcome, grantsOutcome, ...shown];
  const denial = outcomes.find((outcome) => outcome?.ok === false);
  const loading = outcomes.some((outcome) => outcome === undefined);

  const [roleId, setRoleId] = useState<string | null>(null);
  const editing = useWorkflowStep(
    "accessRole",
    "access-role",
    roleId !== null,
    () => setRoleId(null),
  );
  const role = roles.find(({ _id }) => _id === roleId);
  const [dialog, setDialog] = useState<"copy" | "archive" | null>(null);
  const step = useRef<HTMLDivElement>(null);
  // A role opens at its own top, wherever in the list it was pressed.
  useEffect(() => {
    if (roleId === null) return;
    step.current?.scrollIntoView?.({ block: "start", behavior: "auto" });
    step.current?.focus({ preventScroll: true });
  }, [roleId]);

  if (roleId !== null)
    return (
      <div ref={step} tabIndex={-1} className="scroll-mt-24 outline-none">
        {role === undefined ? (
          <>
            <PageHeader title={t("title")} backFallbackHref={ROUTES.access} />
            <Notice tone="neutral" title={t("roles.missing")} />
          </>
        ) : (
          <>
            <RoleEditor
              key={role._id}
              role={role}
              staffLineEnabled={list?.staffLineEnabled ?? false}
              singleAdminOrg={singleAdminOrg}
              canManage={canManage}
              onCopy={() => setDialog("copy")}
              onArchive={() => setDialog("archive")}
            />
            <RoleNameDialog
              open={dialog === "copy"}
              source={role}
              singleAdminOrg={singleAdminOrg}
              onClose={() => setDialog(null)}
              // The copy takes the place of its source; Back leads to the list.
              onDone={setRoleId}
            />
            <ArchiveRoleDialog
              open={dialog === "archive"}
              role={role}
              onClose={() => setDialog(null)}
              onDone={() => editing.back()}
            />
          </>
        )}
      </div>
    );

  return (
    <div className="space-y-3">
      <PageHeader
        title={t("title")}
        compact
        helpText={t("summary")}
        backFallbackHref={ROUTES.dashboard}
      />
      <TabList
        id={tabBaseId}
        label={t("title")}
        low
        value={tab}
        onValueChange={(next) => {
          setAsked(false);
          setTab(next);
        }}
        tabs={TABS.map((value) => ({
          value,
          label: t(`tabs.${value}`),
          ...(value === "approvals" && approvals.length > 0
            ? { badge: <CountBadge tone="accent" count={approvals.length} /> }
            : {}),
        }))}
      />
      {asked ? (
        <Notice
          tone="pending"
          title={t("roles.asked")}
          testId="access-member-pending-approval-banner"
        />
      ) : null}
      <div {...tabPanelProps(tabBaseId, tab)}>
        {denial?.ok === false ? (
          <ReadDenied outcome={denial} />
        ) : loading ? (
          <Notice
            tone="neutral"
            title={t("common.loading")}
            testId="access-screen-loading"
          />
        ) : tab === "who" ? (
          <AccessWhoTab
            areas={holders ?? []}
            leavers={leaversOutcome}
            canManage={canManage}
            onOpenPerson={setPerson}
          />
        ) : tab === "roles" ? (
          <AccessRolesTab
            roles={roles}
            singleAdminOrg={singleAdminOrg}
            canManage={canManage}
            onOpenRole={(next) => {
              setRoleId(next);
              editing.enter();
            }}
          />
        ) : tab === "members" ? (
          <AccessMembersTab roles={roles} onOpenPerson={setPerson} />
        ) : tab === "approvals" ? (
          <AccessApprovalsTab approvals={approvals} canManage={canManage} />
        ) : (
          <div className="space-y-5">
            <AccessHistoryTab history={history ?? []} />
            <PayViewsSection />
          </div>
        )}
      </div>
      {tab === "who" || tab === "members" ? (
        <MemberRolesSheet
          person={person}
          roles={roles}
          singleAdminOrg={singleAdminOrg}
          canManage={canManage}
          onClose={() => setPerson(null)}
          onAsked={() => setAsked(true)}
        />
      ) : null}
    </div>
  );
}
