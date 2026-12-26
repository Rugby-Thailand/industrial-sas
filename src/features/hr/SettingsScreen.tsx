"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useId, type ReactElement, type ReactNode } from "react";

import { CursorPagination } from "@/components/system/CursorPagination";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { RowList } from "@/components/ui/ListRow";
import { hrRefs } from "@/lib/convex/hrApi";
import { useDeepLinkFocus, useQueryParams } from "@/lib/deepLink";
import {
  readSettingsSection,
  SETTINGS_LIST_DEFAULTS,
  type HrSettingsSection,
} from "@/lib/hrSettingsSections";
import { FOCUS_TARGET_IDS } from "@/lib/navigation";

import { BranchesPanel } from "./HrBranches";
import { CompanyProfilePanel } from "./HrCompanyProfile";
import { useHrListCriteria, navigationKey } from "./HrListCriteria";
import { OrganizationPanel } from "./HrOrgMasters";
import { HrPagedState, HrSearchField, useHrPagedQuery } from "./HrPagedList";
import { HrPolicySettings } from "./HrPolicySettings";
import { HrInlineError, useHrBack, WriteFeedback } from "./HrShared";
import { ApprovalSteps } from "./settings/ApprovalSteps";
import { ClockDevices } from "./settings/ClockDevices";
import { ClockPlaces } from "./settings/ClockPlaces";
import { DocumentNumbers } from "./settings/DocumentNumbers";
import { HolidaysSettings } from "./settings/HolidaysSettings";
import { LateRules } from "./settings/LateRules";
import { LeaverRules } from "./settings/LeaverRules";
import { MoneySettings } from "./settings/MoneySettings";
import { OvertimeRules } from "./settings/OvertimeRules";
import { ReminderRules } from "./settings/ReminderRules";
import { RequestTypes } from "./settings/RequestTypes";
import { SettingsGate } from "./settings/SettingsGate";
import { SettingsList } from "./settings/SettingsList";
import { SystemFacts } from "./settings/SystemFacts";
import { useHrWrite } from "./useHrWrite";

/**
 * Settings: a list of rows, and behind each row a page of its own. The page
 * is named by `?section=`, so its links, its Back and search keep working.
 */
export function HrSettingsScreen() {
  const t = useTranslations("Hr.settingsPages");
  const back = useHrBack();
  const section = readSettingsSection(useQueryParams());
  const help = useSettingsHelp(section);
  return (
    <>
      <PageHeader
        title={
          section === null
            ? t("title")
            : t(`row.${section === "branches" ? "company" : section}`)
        }
        helpText={help}
        {...back}
      />
      <SettingsGate section={section}>
        {section === null ? (
          <SettingsList />
        ) : (
          <SettingsPage key={section} section={section} />
        )}
      </SettingsGate>
    </>
  );
}

/** What a page needs explained once; it stays behind the ⓘ. */
function useSettingsHelp(section: HrSettingsSection | null): ReactNode {
  const t = useTranslations("Hr.settings");
  const policy = useTranslations("Hr.policy");
  switch (section) {
    case "organization":
      return t("organizationIntro");
    case "holidays":
      return t("holidaysIntro");
    case "access":
      return t("accessIntro");
    case "leave":
      return `${policy("legalHint")} ${policy("countingHint")}`;
    case "notices":
    case "payslips":
      return policy("companyHint");
    default:
      return undefined;
  }
}

/** Every section has its page; the return type fails the build without one. */
function SettingsPage({
  section,
}: {
  readonly section: HrSettingsSection;
}): ReactElement {
  switch (section) {
    case "rest":
      return <SettingsList rest />;
    case "company":
    case "branches":
      return <CompanyAndBranches branches={section === "branches"} />;
    case "organization":
      return <OrganizationPanel />;
    case "holidays":
      return <HolidaysSettings />;
    case "leave":
      return <HrPolicySettings capability="LEAVE" />;
    case "notices":
      return <HrPolicySettings capability="ANNOUNCEMENTS" />;
    case "payslips":
      return <HrPolicySettings capability="PAYSLIPS" />;
    case "late":
      return <LateRules />;
    case "approvals":
      return <ApprovalSteps />;
    case "requests":
      return <RequestTypes />;
    case "places":
      return <ClockPlaces />;
    case "overtime":
      return <OvertimeRules />;
    case "leavers":
      return <LeaverRules />;
    case "money":
      return <MoneySettings />;
    case "reminders":
      return <ReminderRules />;
    case "documents":
      return <DocumentNumbers />;
    case "devices":
      return <ClockDevices />;
    case "access":
      return <AccessPanel />;
    case "policy":
      return <SystemFacts />;
  }
}

/** `?section=branches` opens the same page at its branches. */
function CompanyAndBranches({ branches }: { readonly branches: boolean }) {
  const token = navigationKey(
    useQueryParams(),
    Object.keys(SETTINGS_LIST_DEFAULTS),
  );
  useDeepLinkFocus(branches ? FOCUS_TARGET_IDS.branches : null, true, token);
  return (
    <div className="grid items-start gap-8 xl:grid-cols-2">
      <CompanyProfilePanel />
      <BranchesPanel />
    </div>
  );
}

function AccessPanel() {
  const t = useTranslations("Hr.settings");
  const id = useId();
  const [criteria, setCriteria, entry] = useHrListCriteria(
    SETTINGS_LIST_DEFAULTS,
    "settings",
  );
  const { view, paging } = useHrPagedQuery(
    hrRefs.accessMembersPage,
    criteria.mq === "" ? {} : { search: criteria.mq },
    "settings-access",
    entry,
  );
  return (
    <section
      id={FOCUS_TARGET_IDS.access}
      aria-label={t("access")}
      className="max-w-3xl space-y-4"
    >
      <HrSearchField
        id={`${id}-search`}
        label={t("memberSearch")}
        placeholder={t("memberSearchHint")}
        value={criteria.mq}
        onSettled={(mq) => setCriteria({ mq }, true)}
      />
      <HrPagedState
        view={view}
        refused={(code) => <HrInlineError code={code} />}
      >
        {(result, items) =>
          !result.provisioned ? (
            <Notice
              tone="warning"
              title={t("notProvisioned")}
              body={t("notProvisionedHint")}
            />
          ) : items.length === 0 ? (
            <p className="text-sm text-muted">
              {t(criteria.mq === "" ? "noMembers" : "noMemberMatches")}
            </p>
          ) : (
            <RowList flush>
              {items.map((member) => (
                <MemberAccessRow key={member.userId} member={member} />
              ))}
            </RowList>
          )
        }
      </HrPagedState>
      <CursorPagination {...paging} label={t("memberPagination")} />
    </section>
  );
}

function MemberAccessRow({
  member,
}: {
  readonly member: {
    userId: string;
    displayName: string;
    roles: readonly string[];
  };
}) {
  const t = useTranslations("Hr.settings");
  const fixed = member.roles.filter(
    (role) => role === "HR_ADMIN" || role === "ORG_ADMIN",
  );
  return (
    <li className="space-y-1 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-text">{member.displayName}</span>
        {fixed.length > 0 ? (
          <span className="text-xs text-muted">
            {fixed.map((role) => t(`role.${role}`)).join(", ")}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-4">
        {(["HR_EMPLOYEE", "HR_SUPERVISOR"] as const).map((role) => (
          <RoleToggle key={role} member={member} role={role} />
        ))}
      </div>
    </li>
  );
}

function RoleToggle({
  member,
  role,
}: {
  readonly member: {
    userId: string;
    displayName: string;
    roles: readonly string[];
  };
  readonly role: "HR_EMPLOYEE" | "HR_SUPERVISOR";
}) {
  const t = useTranslations("Hr.settings");
  const set = useMutation(hrRefs.setMemberAccess);
  const write = useHrWrite(`access:${member.userId}:${role}`);
  usePendingGuard(write.pending);
  return (
    <div className="space-y-1">
      <label className="flex min-h-touch items-center gap-2 text-sm text-text">
        <CheckboxControl
          checked={member.roles.includes(role)}
          disabled={write.locked}
          onChange={(event) => {
            const granted = event.target.checked;
            void write.submit((requestId) =>
              set({ requestId, userId: member.userId, role, granted }),
            );
          }}
          aria-label={t("roleFor", {
            role: t(`role.${role}`),
            name: member.displayName,
          })}
        />
        {t(`role.${role}`)}
      </label>
      <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
    </div>
  );
}
