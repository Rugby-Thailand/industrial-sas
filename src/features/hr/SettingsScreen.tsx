"use client";

import { useMutation } from "convex/react";
import { CalendarDays, ShieldCheck, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { CursorPagination } from "@/components/system/CursorPagination";
import {
  useDraftGuard,
  usePendingGuard,
} from "@/components/providers/draftGuard";
import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { guardedNavigate } from "@/lib/navigationGuard";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { Disclosure } from "@/components/ui/Disclosure";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { IconButton } from "@/components/ui/IconButton";
import { HrSiteSelect } from "./HrSiteSelect";
import { hrRefs } from "@/lib/convex/hrApi";
import {
  useDeepLinkFocus,
  useQueryParams,
  useUrlBackedState,
} from "@/lib/deepLink";
import {
  FOCUS_TARGET_IDS,
  HR_CODES,
  HR_SETTINGS_CODES,
  readSettingsSection,
} from "@/lib/navigation";

import { formatBusinessDate } from "./format";
import { useCan } from "@/hooks/useCan";
import { BranchesPanel } from "./HrBranches";
import { CompanyProfilePanel } from "./HrCompanyProfile";
import { OrganizationPanel } from "./HrOrgMasters";
import { ShiftsLinks } from "./shifts/ShiftsLinks";
import { SettingsHeading } from "./HrSettingsHeading";
import { HrPolicySettings } from "./HrPolicySettings";
import {
  Facts,
  HrGate,
  HrInlineError,
  useHrBack,
  WriteFeedback,
} from "./HrShared";
import { useHrListCriteria, navigationKey } from "./HrListCriteria";
import { HrPagedState, HrSearchField, useHrPagedQuery } from "./HrPagedList";
import { useHrWrite, type HrWriteState } from "./useHrWrite";

const CSV_COLUMNS =
  "period_id, period_version, site_code, employee_code, employee_name, business_date, timezone, planned_start, planned_end, actual_start, actual_end, worked_minutes, outside_shift_minutes, disposition, correction_reason";

export function HrSettingsScreen() {
  const t = useTranslations("Hr.settings");
  const back = useHrBack();
  return (
    <>
      <PageHeader title={t("title")} helpText={t("summary")} {...back} />
      <HrGate code={HR_SETTINGS_CODES}>
        <SettingsSections />
      </HrGate>
    </>
  );
}

/**
 * `?section=holidays|access|policy|company|branches|organization` moves to
 * that panel once access settles.
 */
const LIST_DEFAULTS = { hsite: "", hyear: "", mq: "" } as const;
const LIST_KEYS = Object.keys(LIST_DEFAULTS);

function SettingsSections() {
  const params = useQueryParams();
  const section = readSettingsSection(params);
  // List filters live in the URL too; typing in them is not a navigation.
  const token = navigationKey(params, LIST_KEYS);
  useDeepLinkFocus(
    section === null ? null : FOCUS_TARGET_IDS[section],
    true,
    token,
  );
  // Policy detail is closed until asked for; a link to it opens it in the
  // same render, so the section is open before focus moves there (on load,
  // reload and Back/Forward alike).
  const [policyOpen, setPolicyOpen] = useUrlBackedState(
    token,
    section === "policy",
  );
  // Each section asks the server for its own data, so one the reader may not
  // open is left out, not shown refused.
  const holidays = useCan("companyHolidays", "read");
  const basicRoles = useHrCan(HR_CODES.basicRoles);
  const rules = useHrCan(HR_CODES.rules);
  const schedule = useHrCan(HR_CODES.schedule);
  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      {holidays ? <HolidaysPanel /> : null}
      {basicRoles ? <AccessPanel /> : null}
      {rules ? (
        <>
          <HrPolicySettings />
          <PolicyPanel open={policyOpen} onToggle={setPolicyOpen} />
          <CompanyProfilePanel />
          <BranchesPanel />
          <OrganizationPanel />
        </>
      ) : null}
      {schedule ? <ShiftsLinks /> : null}
    </div>
  );
}

function HolidaysPanel() {
  const t = useTranslations("Hr.settings");
  const access = useHrAccess();
  const id = useId();
  const [criteria, setCriteria, entry] = useHrListCriteria(
    LIST_DEFAULTS,
    "settings",
  );
  // With a complete site list an unknown site falls back to the first one;
  // beyond the preloaded list the URL's site is used and the server
  // authorizes it (an unavailable site is refused visibly).
  const site =
    access.sites.some((option) => option.id === criteria.hsite) ||
    (access.sitesComplete === false && criteria.hsite !== "")
      ? criteria.hsite
      : (access.sites[0]?.id ?? "");
  const setSite = (next: string) =>
    setCriteria({ hsite: next === access.sites[0]?.id ? "" : next, hyear: "" });
  return (
    <Panel
      id={FOCUS_TARGET_IDS.holidays}
      aria-labelledby={`${id}-title`}
      className="space-y-4"
    >
      <SettingsHeading
        id={`${id}-title`}
        icon={<CalendarDays aria-hidden="true" className="size-5" />}
        title={t("holidays")}
        description={t("holidaysIntro")}
      />
      {access.sites.length === 0 ? (
        <Notice tone="warning" title={t("noSites")} />
      ) : (
        <>
          <div className="grid gap-2 sm:max-w-sm">
            <Label htmlFor={`${id}-site`}>{t("site")}</Label>
            <HrSiteSelect
              id={`${id}-site`}
              surface="settings-holidays"
              value={site}
              // Another site remounts the holiday form; an unsent holiday
              // asks first instead of disappearing.
              onChange={(next) => guardedNavigate(() => setSite(next))}
              placeholder={t("site")}
              emptyLabel={t("noSites")}
            />
          </div>
          {site === "" ? null : (
            <SiteHolidays
              key={site}
              warehouseId={site}
              year={criteria.hyear}
              entry={entry}
              onYear={(hyear) => setCriteria({ hyear }, true)}
            />
          )}
        </>
      )}
    </Panel>
  );
}

function SiteHolidays({
  warehouseId,
  year,
  entry,
  onYear,
}: {
  readonly warehouseId: string;
  readonly year: string;
  readonly entry: string | null;
  readonly onYear: (year: string) => void;
}) {
  const t = useTranslations("Hr.settings");
  const form = useTranslations("Hr.form");
  const holidaysT = useTranslations("Hr.holidays");
  const canCreate = useCan("companyHolidays", "create");
  const canUpdate = useCan("companyHolidays", "update");
  const canDelete = useCan("companyHolidays", "delete");
  const locale = useLocale();
  const id = useId();
  // Years are entered as shown in the locale (Buddhist era in Thai).
  const yearOffset = locale === "th" ? 543 : 0;
  const yearValid =
    year === "" ||
    (/^\d{4}$/.test(year) &&
      Number(year) - yearOffset >= 1900 &&
      Number(year) - yearOffset <= 2200);
  const { view, paging } = useHrPagedQuery(
    hrRefs.holidaysPage,
    yearValid
      ? {
          warehouseId,
          ...(year === "" ? {} : { year: Number(year) - yearOffset }),
        }
      : "skip",
    "settings-holidays",
    entry,
  );
  const save = useMutation(hrRefs.saveHoliday);
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const [errors, setErrors] = useState<{ date?: string; name?: string }>({});
  const adding = useHrWrite(`holiday:${warehouseId}`);
  useDraftGuard(
    adding.state.kind !== "SAVED" && (date !== "" || name.trim() !== ""),
    () => {
      setDate("");
      setName("");
      setErrors({});
    },
    adding.pending,
  );

  const visibleHolidays = view.kind === "ready" ? view.rows : [];
  const existingHolidayMatch = date
    ? visibleHolidays.find((item) => item.date === date)
    : undefined;
  const existingNameReadOnly = existingHolidayMatch !== undefined && !canUpdate;
  const newDateBlocked =
    date !== "" && existingHolidayMatch === undefined && !canCreate;
  const displayedName = existingNameReadOnly ? existingHolidayMatch.name : name;

  const add = async () => {
    if (existingNameReadOnly || newDateBlocked) return;
    const next: { date?: string; name?: string } = {};
    if (date === "") next.date = t("dateRequired");
    if (displayedName.trim() === "") next.name = t("nameRequired");
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    cleared(
      await adding.submit((requestId) =>
        save({ requestId, warehouseId, date, name: displayedName.trim() }),
      ),
    );
  };
  const cleared = (result: HrWriteState<unknown>) => {
    if (result.kind === "SAVED") {
      setDate("");
      setName("");
    }
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void add();
  };
  // Typing after a save starts the next holiday: the finished write no
  // longer speaks for it, so the new text is guarded as unsent.
  const startNext = () => {
    if (adding.state.kind === "SAVED") adding.reset();
  };

  return (
    <div className="space-y-4">
      {canCreate || canUpdate ? (
        <form
          onSubmit={onSubmit}
          noValidate
          className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-start"
        >
          <FormField
            id={`${id}-date`}
            label={t("holidayDate")}
            required
            error={errors.date}
          >
            {(field) => (
              <Input
                {...field}
                type="date"
                disabled={adding.locked}
                value={date}
                onChange={(e) => {
                  startNext();
                  setDate(e.target.value);
                }}
              />
            )}
          </FormField>
          <FormField
            id={`${id}-name`}
            label={t("holidayName")}
            required
            error={errors.name}
            hint={
              existingNameReadOnly
                ? holidaysT("existingReadOnlyHint")
                : newDateBlocked
                  ? holidaysT("createRequiredHint")
                  : undefined
            }
          >
            {(field) => (
              <Input
                {...field}
                value={displayedName}
                readOnly={existingNameReadOnly}
                disabled={adding.locked}
                maxLength={120}
                onChange={(e) => {
                  if (existingNameReadOnly) return;
                  startNext();
                  setName(e.target.value);
                }}
              />
            )}
          </FormField>
          <Button
            type="submit"
            className="sm:mt-6"
            disabled={adding.locked || existingNameReadOnly || newDateBlocked}
            data-testid="hr-holiday-add"
          >
            {adding.pending ? form("submitting") : t("addHoliday")}
          </Button>
        </form>
      ) : null}
      <WriteFeedback
        state={adding.state}
        onRetry={() => void adding.retry().then(cleared)}
      />
      <div className="space-y-3 border-t border-border pt-4">
        <div className="flex flex-wrap items-end gap-3">
          <FormField
            id={`${id}-year`}
            label={t("holidayYear")}
            hint={t("holidayYearHint")}
            error={yearValid ? undefined : t("holidayYearInvalid")}
          >
            {(field) => (
              <Input
                {...field}
                type="number"
                inputMode="numeric"
                min={1900 + yearOffset}
                max={2200 + yearOffset}
                value={year}
                onChange={(event) => onYear(event.target.value)}
                className="sm:w-32"
              />
            )}
          </FormField>
          {year === "" ? null : (
            <Button type="button" variant="ghost" onClick={() => onYear("")}>
              {t("allYears")}
            </Button>
          )}
        </div>
        {yearValid ? (
          <>
            <HrPagedState
              view={view}
              refused={(code) => <HrInlineError code={code} />}
            >
              {(_value, items) =>
                items.length === 0 ? (
                  <p className="text-sm text-muted">
                    {t(year === "" ? "noHolidays" : "noHolidaysInYear")}
                  </p>
                ) : (
                  <RowList>
                    {items.map((holiday) => (
                      <HolidayRow
                        key={holiday.id}
                        holiday={holiday}
                        canDelete={canDelete}
                      />
                    ))}
                  </RowList>
                )
              }
            </HrPagedState>
            <CursorPagination {...paging} label={t("holidayPagination")} />
          </>
        ) : null}
      </div>
    </div>
  );
}

function HolidayRow({
  holiday,
  canDelete = true,
}: {
  readonly holiday: { id: string; date: string; name: string };
  readonly canDelete?: boolean;
}) {
  const t = useTranslations("Hr.settings");
  const locale = useLocale();
  const remove = useMutation(hrRefs.deleteHoliday);
  const removing = useHrWrite(`holiday:delete:${holiday.id}`);
  usePendingGuard(removing.pending);
  const send = () =>
    void removing.submit((requestId) =>
      remove({ requestId, holidayId: holiday.id }),
    );
  return (
    <ListRow
      title={formatBusinessDate(holiday.date, locale, {
        weekday: true,
        short: true,
      })}
      facts={holiday.name}
      actions={
        canDelete ? (
          <IconButton
            variant="ghost"
            disabled={removing.locked}
            label={t("removeHoliday", { name: holiday.name })}
            onClick={send}
          >
            <Trash2 aria-hidden="true" />
          </IconButton>
        ) : undefined
      }
      footer={
        <WriteFeedback
          state={removing.state}
          onRetry={() => void removing.retry()}
        />
      }
    />
  );
}

function AccessPanel() {
  const t = useTranslations("Hr.settings");
  const id = useId();
  const [criteria, setCriteria, entry] = useHrListCriteria(
    LIST_DEFAULTS,
    "settings",
  );
  const { view, paging } = useHrPagedQuery(
    hrRefs.accessMembersPage,
    criteria.mq === "" ? {} : { search: criteria.mq },
    "settings-access",
    entry,
  );
  return (
    <Panel
      id={FOCUS_TARGET_IDS.access}
      aria-labelledby={`${id}-title`}
      className="space-y-4"
    >
      <SettingsHeading
        id={`${id}-title`}
        icon={<ShieldCheck aria-hidden="true" className="size-5" />}
        title={t("access")}
        description={t("accessIntro")}
      />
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
            <RowList>
              {items.map((member) => (
                <MemberAccessRow key={member.userId} member={member} />
              ))}
            </RowList>
          )
        }
      </HrPagedState>
      <CursorPagination {...paging} label={t("memberPagination")} />
    </Panel>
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
  // The two below have a switch. Every other HR role is only named.
  const fixed = member.roles.filter(
    (role) => role !== "HR_EMPLOYEE" && role !== "HR_SUPERVISOR",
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

function PolicyPanel({
  open,
  onToggle,
}: {
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
}) {
  const t = useTranslations("Hr.settings");
  const access = useHrAccess();
  return (
    <Panel className="py-1 xl:col-span-2">
      <Disclosure
        plain
        keepMounted
        id={FOCUS_TARGET_IDS.policy}
        label={t("policy")}
        open={open}
        onToggle={onToggle}
        contentClassName="space-y-3"
        testId="hr-settings-policy-toggle"
      >
        <Facts
          items={[
            { label: t("timezone"), value: access.timezone ?? "—" },
            { label: t("clockMethod"), value: t("clockMethodValue") },
            { label: t("holidayEdits"), value: t("holidayNote") },
            { label: t("limits"), value: t("limitsValue") },
            { label: t("reverification"), value: t("reverificationValue") },
            {
              label: t("csv"),
              value: (
                <>
                  <span className="block font-mono text-xs break-words">
                    {CSV_COLUMNS}
                  </span>
                  <span className="mt-1 block font-normal text-muted">
                    {t("csvNote")}
                  </span>
                </>
              ),
            },
          ]}
        />
      </Disclosure>
    </Panel>
  );
}
