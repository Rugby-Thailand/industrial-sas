"use client";

import { useTranslations } from "next-intl";

import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";

import { RadioFieldset } from "../HrOrgShared";
import type { FormParts, Required } from "./employeeDraft";
import {
  MemberPickerField,
  SelectField,
  type MemberOption,
} from "./MemberPickerField";
import { orgOptions, type useOrgOptions } from "./orgOptions";

export function AssignmentFields({
  parts,
  options,
  required,
}: {
  readonly parts: FormParts;
  readonly options: ReturnType<typeof useOrgOptions>;
  readonly required: Required;
}) {
  const t = useTranslations("Hr.employees");
  const { id, employee, draft, errors, set } = parts;
  const supervisorOption = (member: MemberOption) =>
    member.userId === draft.userId
      ? null
      : { value: member.userId, label: member.displayName };

  return (
    <>
      <SelectField
        id={`${id}-department`}
        label={t("department")}
        required={required.departmentId}
        value={draft.departmentId}
        onChange={(value) => set("departmentId", value)}
        options={orgOptions(
          options.department,
          draft.departmentId,
          employee?.departmentName,
          required.departmentId ? null : t("noDepartment"),
          t,
        )}
        error={errors.departmentId}
        placeholder={t("chooseDepartment")}
        empty={t("noOptions")}
        pending={options.department === undefined}
      />
      <SelectField
        id={`${id}-position`}
        label={t("position")}
        required={required.positionId}
        value={draft.positionId}
        onChange={(value) => set("positionId", value)}
        options={orgOptions(
          options.position,
          draft.positionId,
          employee?.positionName,
          required.positionId ? null : t("noPosition"),
          t,
        )}
        error={errors.positionId}
        placeholder={t("choosePosition")}
        empty={t("noOptions")}
        pending={options.position === undefined}
      />
      <SelectField
        id={`${id}-level`}
        label={t("level")}
        value={draft.levelId}
        onChange={(value) => set("levelId", value)}
        options={orgOptions(
          options.level,
          draft.levelId,
          employee?.levelName,
          t("noLevel"),
          t,
        )}
        error={errors.levelId}
        placeholder={t("noLevel")}
        empty={t("noOptions")}
        pending={options.level === undefined}
      />
      <MemberPickerField
        id={`${id}-supervisor`}
        surface={`employee-form:${employee?.id ?? "new"}:supervisor`}
        label={t("supervisor")}
        value={draft.supervisorUserId}
        known={
          employee?.supervisorUserId === undefined
            ? undefined
            : {
                userId: employee.supervisorUserId,
                label: employee.supervisorName ?? t("unknownMember"),
              }
        }
        onChange={(value) => set("supervisorUserId", value)}
        error={errors.supervisorUserId}
        none={t("noSupervisor")}
        option={supervisorOption}
      />
      <SelectField
        id={`${id}-branch`}
        label={t("branch")}
        value={draft.branchId}
        onChange={(value) => set("branchId", value)}
        options={orgOptions(
          options.branch,
          draft.branchId,
          employee?.branchName,
          t("noBranch"),
          t,
        )}
        error={errors.branchId}
        placeholder={t("noBranch")}
        empty={t("noOptions")}
        pending={options.branch === undefined}
      />
    </>
  );
}

export function ContractFields({ parts }: { readonly parts: FormParts }) {
  const t = useTranslations("Hr.employees");
  const { id, baseline, draft, errors, set } = parts;
  return (
    <>
      <RadioFieldset
        id={`${id}-type`}
        legend={t("employmentType")}
        value={draft.employmentType}
        options={(["PERMANENT", "FIXED_TERM"] as const).map((type) => ({
          value: type,
          label: t(`employmentTypeValue.${type}`),
        }))}
        onChange={(type) => set("employmentType", type)}
        error={errors.employmentType}
      />
      <div className="grid gap-3 sm:grid-cols-2 sm:items-start">
        <label className="flex min-h-touch items-center gap-2 text-sm text-text">
          <CheckboxControl
            checked={draft.onProbation}
            onChange={(e) => set("onProbation", e.target.checked)}
          />
          {t("onProbation")}
        </label>
        {draft.onProbation ? (
          <FormField
            id={`${id}-probation`}
            label={t("probationEnd")}
            required
            error={errors.probationEndDate}
          >
            {(field) => (
              <Input
                {...field}
                type="date"
                value={draft.probationEndDate}
                min={draft.employmentStartDate}
                max={
                  baseline?.probationConfirmedDate ??
                  baseline?.firstEffectiveDate ??
                  baseline?.separation?.lastWorkingDate
                }
                onChange={(e) => set("probationEndDate", e.target.value)}
              />
            )}
          </FormField>
        ) : null}
      </div>
    </>
  );
}
