"use client";

import { useTranslations } from "next-intl";
import { useEffect, type ReactElement, type ReactNode } from "react";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { PageHeader } from "@/components/ui/PageHeader";
import { useRouter } from "@/i18n/navigation";
import { useDeepLinkFocus, useQueryParams } from "@/lib/deepLink";
import {
  readSettingsSection,
  SETTINGS_ACCESS,
  SETTINGS_LIST_DEFAULTS,
  type SettingsPageKey,
} from "@/lib/hrSettingsSections";
import { FOCUS_TARGET_IDS, ROUTES } from "@/lib/navigation";

import { HolidayCalendar } from "./holidays/HolidayCalendar";
import { BranchesPanel } from "./HrBranches";
import { CompanyProfilePanel } from "./HrCompanyProfile";
import { navigationKey } from "./HrListCriteria";
import { OrganizationPanel } from "./HrOrgMasters";
import { PayslipSettings } from "./settings/PayslipSettings";
import { useHrBack } from "./HrShared";
import { ApprovalSteps } from "./settings/ApprovalSteps";
import { ClockDevices } from "./settings/ClockDevices";
import { ClockPlaces } from "./settings/ClockPlaces";
import { DocumentNumbers } from "./settings/DocumentNumbers";
import { LateRules } from "./settings/LateRules";
import { LeaveSettings } from "./settings/LeaveSettings";
import { LeaveUsed } from "./settings/LeaveUsed";
import { LeaverRules } from "./settings/LeaverRules";
import { MoneySettings } from "./settings/MoneySettings";
import { NewsSettings } from "./settings/NewsSettings";
import { OvertimeRules } from "./settings/OvertimeRules";
import { ReminderRules } from "./settings/ReminderRules";
import { RequestTypes } from "./settings/RequestTypes";
import { SettingsGate } from "./settings/SettingsGate";
import { SettingsList } from "./settings/SettingsList";
import { SystemFacts } from "./settings/SystemFacts";
import { useSettingsAreas } from "./settings/useSettingsAreas";

/**
 * Settings: a list of rows, and behind each row a page of its own. The page
 * is named by `?section=`, so its links, its Back and search keep working.
 */
export function HrSettingsScreen() {
  const section = readSettingsSection(useQueryParams());
  return section === SETTINGS_ACCESS ? (
    <MovedAccess />
  ) : (
    <Settings section={section} />
  );
}

/** Where the old list of Staff and Team lead has gone, for each reader. */
function MovedAccess() {
  const router = useRouter();
  const { access, loading } = useSettingsAreas();
  const target = access ? ROUTES.access : ROUTES.hrEmployees;
  useEffect(() => {
    if (!loading) router.replace(target);
  }, [loading, router, target]);
  return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
}

function Settings({ section }: { readonly section: SettingsPageKey | null }) {
  const t = useTranslations("Hr.settingsPages");
  const back = useHrBack();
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
function useSettingsHelp(section: SettingsPageKey | null): ReactNode {
  const t = useTranslations("Hr.settings");
  const policy = useTranslations("Hr.policy");
  const leave = useTranslations("Hr.leaveSettings");
  switch (section) {
    case "organization":
      return t("organizationIntro");
    case "holidays":
      return t("holidaysIntro");
    case "leave":
      return leave("help");
    case "leave-used":
      return leave("used.help");
    case "notices":
      return leave("news.help");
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
  readonly section: SettingsPageKey;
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
      return <HolidayCalendar surface="settings" />;
    case "leave":
      return <LeaveSettings />;
    case "leave-used":
      return <LeaveUsed />;
    case "notices":
      return <NewsSettings />;
    case "payslips":
      return <PayslipSettings />;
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
