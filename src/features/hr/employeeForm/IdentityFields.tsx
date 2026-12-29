"use client";

import { useLocale, useTranslations } from "next-intl";

import type { HrSite } from "@/components/providers/HrAccessProvider";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { formatBusinessDate } from "../format";
import { HrSiteSelect } from "../HrSiteSelect";
import type { Draft, FormParts } from "./employeeDraft";
import {
  MemberPickerField,
  SelectField,
  type MemberOption,
} from "./MemberPickerField";

export function CodeField({ parts }: { readonly parts: FormParts }) {
  const t = useTranslations("Hr.employees");
  const { id, draft, errors, set, codeHint } = parts;
  return (
    <FormField
      id={`${id}-code`}
      label={t("code")}
      required
      hint={codeHint}
      error={errors.code}
    >
      {(field) => (
        <Input
          {...field}
          value={draft.code}
          autoComplete="off"
          onChange={(e) => set("code", e.target.value)}
        />
      )}
    </FormField>
  );
}

export function NameField({ parts }: { readonly parts: FormParts }) {
  const t = useTranslations("Hr.employees");
  const { id, draft, errors, set } = parts;
  return (
    <FormField
      id={`${id}-name`}
      label={t("name")}
      required
      error={errors.displayName}
    >
      {(field) => (
        <Input
          {...field}
          value={draft.displayName}
          autoComplete="off"
          onChange={(e) => set("displayName", e.target.value)}
        />
      )}
    </FormField>
  );
}

export function SiteField({
  parts,
  sites,
}: {
  readonly parts: FormParts;
  readonly sites: readonly HrSite[];
}) {
  const t = useTranslations("Hr.employees");
  const { id, employee, draft, errors, set } = parts;
  return (
    <div className="grid min-w-0 content-start gap-2">
      <Label htmlFor={`${id}-site`}>{t("workplace")}</Label>
      <HrSiteSelect
        id={`${id}-site`}
        surface={`employee-form:${employee?.id ?? "new"}:site`}
        sites={sites}
        value={draft.siteId}
        onChange={(value) => set("siteId", value)}
        placeholder={t("chooseSite")}
        emptyLabel={t("noSites")}
        invalid={errors.siteId !== undefined}
        {...(errors.siteId === undefined
          ? {}
          : { describedBy: `${id}-site-error` })}
      />
      {errors.siteId ? (
        <p
          id={`${id}-site-error`}
          role="alert"
          className="text-xs leading-relaxed text-danger"
        >
          {errors.siteId}
        </p>
      ) : null}
    </div>
  );
}

export function StartField({ parts }: { readonly parts: FormParts }) {
  const t = useTranslations("Hr.employees");
  const { id, employee, baseline, draft, errors, set } = parts;
  return (
    <FormField
      id={`${id}-start`}
      label={t("employmentStart")}
      required
      error={errors.employmentStartDate}
      hint={
        employee?.leaveServiceStartDate
          ? t("leaveAnniversaryHint", {
              date: employee.leaveServiceStartDate,
            })
          : undefined
      }
    >
      {(field) => (
        <Input
          {...field}
          type="date"
          value={draft.employmentStartDate}
          max={
            baseline?.firstEffectiveDate ??
            baseline?.probationConfirmedDate ??
            baseline?.separation?.lastWorkingDate
          }
          onChange={(e) => set("employmentStartDate", e.target.value)}
        />
      )}
    </FormField>
  );
}

export function EndField({ parts }: { readonly parts: FormParts }) {
  const t = useTranslations("Hr.employees");
  const { id, baseline, draft, errors, set } = parts;
  return (
    <FormField
      id={`${id}-end`}
      label={t("employmentEnd")}
      hint={t("employmentEndHint")}
      error={errors.employmentEndDate}
    >
      {(field) => (
        <Input
          {...field}
          type="date"
          value={draft.employmentEndDate}
          min={baseline?.latestEffectiveDate ?? draft.employmentStartDate}
          onChange={(e) => set("employmentEndDate", e.target.value)}
        />
      )}
    </FormField>
  );
}

export function StatusField({ parts }: { readonly parts: FormParts }) {
  const t = useTranslations("Hr.employees");
  const { id, employee, draft, set } = parts;
  const locale = useLocale();
  return (
    <SelectField
      id={`${id}-status`}
      label={t("employmentStatus")}
      {...(employee?.separation === undefined
        ? {}
        : {
            hint: t("separatedHint", {
              date: formatBusinessDate(
                employee.separation.lastWorkingDate,
                locale,
              ),
            }),
          })}
      value={draft.status}
      onChange={(value) => set("status", value as Draft["status"])}
      options={[
        {
          value: "ACTIVE",
          label: t("active"),
          // Reinstatement is a dated lifecycle event, not a toggle.
          disabled: employee?.separation !== undefined,
        },
        { value: "INACTIVE", label: t("inactive") },
      ]}
      placeholder={t("employmentStatus")}
      empty={t("employmentStatus")}
    />
  );
}

export function AccountField({ parts }: { readonly parts: FormParts }) {
  const t = useTranslations("Hr.employees");
  const { id, employee, draft, errors, set } = parts;
  // An account is selectable when it is unlinked or linked to this employee.
  // A link outside the administrator's site scope arrives only as
  // `linked: true`, without an employee ID or code, and stays unavailable
  // under a generic label. The server still enforces one employee per account.
  const accountOption = (member: MemberOption) => {
    const own =
      employee !== undefined &&
      (member.linkedEmployeeId === employee.id ||
        member.userId === employee.linkedUserId);
    const taken =
      !own && (member.linked === true || member.linkedEmployeeId !== undefined);
    return {
      value: member.userId,
      label: !taken
        ? member.displayName
        : member.linkedEmployeeCode
          ? t("memberLinked", {
              name: member.displayName,
              code: member.linkedEmployeeCode,
            })
          : t("memberLinkedElsewhere", { name: member.displayName }),
      disabled: taken,
    };
  };
  return (
    <MemberPickerField
      id={`${id}-member`}
      surface={`employee-form:${employee?.id ?? "new"}:account`}
      label={t("account")}
      hint={t("accountHint")}
      value={draft.userId}
      known={
        employee?.linkedUserId === undefined
          ? undefined
          : {
              userId: employee.linkedUserId,
              label: employee.linkedName ?? t("unknownMember"),
            }
      }
      onChange={(value) => set("userId", value)}
      error={errors.userId}
      none={t("noAccount")}
      option={accountOption}
    />
  );
}
