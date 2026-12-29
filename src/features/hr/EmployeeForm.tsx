"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import type { HrSite } from "@/components/providers/HrAccessProvider";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { FOCUS_TARGET_IDS } from "@/lib/navigation";
import { cn } from "@/lib/utils";

import { validateEmploymentChronology } from "../../../convex/model/hr/lifecycle";

import { EmployeeHistory } from "./employeeForm/EmployeeHistory";
import {
  draftOf,
  validate,
  type Draft,
  type EmployeeRecord,
  type FieldErrors,
  type FormParts,
  type Required,
} from "./employeeForm/employeeDraft";
import {
  AssignmentFields,
  ContractFields,
} from "./employeeForm/EmploymentFields";
import {
  AccountField,
  CodeField,
  EndField,
  NameField,
  SiteField,
  StartField,
  StatusField,
} from "./employeeForm/IdentityFields";
import { useOrgOptions } from "./employeeForm/orgOptions";
import { ScheduleFields } from "./employeeForm/ScheduleFields";
import { ShiftField, useFirstShift } from "./employeeForm/ShiftField";
import { WriteFeedback, useHrError } from "./HrShared";
import { useHrWrite, type HrWriteState } from "./useHrWrite";

/** What a new person's form keeps folded away. */
const FOLDED: readonly string[] = [
  "departmentId",
  "positionId",
  "levelId",
  "supervisorUserId",
  "branchId",
  "employmentType",
  "probationEndDate",
  "schedule",
  "breakMinutes",
  "startTime",
  "endTime",
  "userId",
];

/**
 * Adding asks for the first day only; the rest is folded away and may follow
 * on the person's page. Editing shows every field.
 */
export function EmployeeForm({
  employee,
  sites,
  today,
  onDone,
}: {
  readonly employee?: EmployeeRecord;
  readonly sites: readonly HrSite[];
  readonly today: string;
  /** Called on Cancel, or with the saved employee after a successful save. */
  readonly onDone: (saved?: { readonly employeeId: string }) => void;
}) {
  const t = useTranslations("Hr.employees");
  const form = useTranslations("Hr.form");
  const access = useHrAccess();
  const adding = employee === undefined;
  const message = useHrError();
  const id = useId();
  const save = useMutation(hrRefs.saveEmployee);
  const [baseline, setBaseline] = useState(employee);
  const [initial, setInitial] = useState<Draft>(() =>
    draftOf(employee, sites, today),
  );
  const [draft, setDraft] = useState<Draft>(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const write = useHrWrite(
    `employee:${baseline?.id ?? "new"}:${baseline?.version ?? 0}`,
  );
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  if (
    !dirty &&
    !write.locked &&
    employee &&
    employee.version > (baseline?.version ?? 0)
  ) {
    const next = draftOf(employee, sites, today);
    setBaseline(employee);
    setInitial(next);
    setDraft(next);
    setErrors({});
  }
  const firstShift = useFirstShift(adding ? draft.siteId : "", (hours) => {
    setInitial((current) => ({ ...current, ...hours }));
    setDraft((current) => ({ ...current, ...hours }));
  });
  const options = useOrgOptions(employee);
  // Mirrors the server: a legacy ACTIVE employee saved without an assignment
  // is not forced to pick one; reactivated or assigned employees are. A new
  // one gets it later (`assignLater`).
  const enforced = (field: "departmentId" | "positionId") =>
    employee !== undefined &&
    (employee.status !== "ACTIVE" || employee[field] !== undefined);
  const required: Required = {
    departmentId:
      draft.status === "ACTIVE" &&
      enforced("departmentId") &&
      (options.department?.some((row) => row.status === "ACTIVE") ?? false),
    positionId:
      draft.status === "ACTIVE" &&
      enforced("positionId") &&
      (options.position?.some((row) => row.status === "ACTIVE") ?? false),
  };
  // A new employee starts from the suggested running code; it stays editable.
  const suggestion = useQuery(
    hrRefs.suggestEmployeeCode,
    employee === undefined ? {} : "skip",
  ) as { ok?: boolean; value?: { ok?: boolean; code?: unknown } } | undefined;
  // No suggestion left this year: say so beside the code instead of guessing.
  const suggestionRefused =
    suggestion?.ok === true && suggestion.value?.ok === false
      ? message("EMPLOYEE_CODE_EXHAUSTED")
      : undefined;
  const suggestedCode =
    suggestion?.ok === true &&
    suggestion.value?.ok === true &&
    typeof suggestion.value.code === "string"
      ? suggestion.value.code
      : undefined;
  if (
    suggestedCode !== undefined &&
    employee === undefined &&
    initial.code === "" &&
    draft.code === ""
  ) {
    setInitial((current) => ({ ...current, code: suggestedCode }));
    setDraft((current) => ({ ...current, code: suggestedCode }));
  }
  // Unsaved edits survive search and navigation unless the user discards.
  useDraftGuard(
    write.state.kind !== "SAVED" && dirty,
    () => {
      setDraft(initial);
      setErrors({});
    },
    write.pending,
  );
  const set = <Key extends keyof Draft>(key: Key, value: Draft[Key]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const send = async (preserveLeaveAnniversary = false) => {
    if (firstShift.pending) return;
    const next = validate(draft, required, t);
    if (baseline !== undefined) {
      const invalidDates = validateEmploymentChronology(
        baseline,
        {
          employmentStartDate: draft.employmentStartDate,
          employmentEndDate: draft.employmentEndDate || undefined,
          probationEndDate: draft.onProbation
            ? draft.probationEndDate
            : undefined,
        },
        {
          first:
            baseline.firstEffectiveDate ??
            baseline.probationConfirmedDate ??
            baseline.separation?.lastWorkingDate,
          last:
            baseline.latestEffectiveDate ??
            baseline.probationConfirmedDate ??
            baseline.separation?.lastWorkingDate,
        },
      );
      if (invalidDates) next[invalidDates.field] = message(invalidDates.code);
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const result = await write.submit((requestId) =>
      save({
        requestId,
        replaceOrgFields: true,
        ...(preserveLeaveAnniversary
          ? { preserveLeaveAnniversary: true as const }
          : {}),
        ...(baseline === undefined
          ? { assignLater: true as const }
          : { employeeId: baseline.id, expectedVersion: baseline.version }),
        warehouseId: draft.siteId,
        code: draft.code.trim(),
        displayName: draft.displayName.trim(),
        ...(draft.userId === "" ? {} : { userId: draft.userId }),
        ...(draft.supervisorUserId === ""
          ? {}
          : { supervisorUserId: draft.supervisorUserId }),
        employmentStartDate: draft.employmentStartDate,
        ...(draft.employmentEndDate === ""
          ? {}
          : { employmentEndDate: draft.employmentEndDate }),
        status: draft.status,
        ...(draft.branchId === "" ? {} : { branchId: draft.branchId }),
        ...(draft.departmentId === ""
          ? {}
          : { departmentId: draft.departmentId }),
        ...(draft.positionId === "" ? {} : { positionId: draft.positionId }),
        ...(draft.levelId === "" ? {} : { levelId: draft.levelId }),
        ...(draft.employmentType === ""
          ? {}
          : { employmentType: draft.employmentType }),
        ...(draft.onProbation
          ? { probationEndDate: draft.probationEndDate }
          : {}),
        ...(draft.hasSchedule
          ? {
              schedule: {
                workDays: [...draft.workDays].sort(),
                startTime: draft.startTime,
                endTime: draft.endTime,
                endsNextDay: draft.endsNextDay,
                breakMinutes: Number(draft.breakMinutes),
              },
            }
          : {}),
      }),
    );
    finish(result);
  };
  const finish = (result: HrWriteState<unknown>) => {
    if (result.kind === "SAVED") {
      const value = result.value as { readonly documentId?: unknown } | null;
      const employeeId =
        baseline?.id ??
        (typeof value?.documentId === "string" ? value.documentId : undefined);
      onDone(employeeId === undefined ? undefined : { employeeId });
    }
    if (result.kind === "REFUSED" && result.field !== undefined) {
      const field = result.field === "warehouseId" ? "siteId" : result.field;
      setErrors({ [field]: message(result.code) } as FieldErrors);
    }
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };

  const parts: FormParts = {
    id,
    employee,
    baseline,
    draft,
    errors,
    set,
    codeHint:
      suggestedCode !== undefined && draft.code === suggestedCode
        ? t("codeSuggested")
        : (suggestionRefused ?? t("codeHint")),
  };
  const assignment = (
    <AssignmentFields parts={parts} options={options} required={required} />
  );
  const [more, setMore] = useState(false);
  const folded = Object.keys(errors).some((field) => FOLDED.includes(field));

  return (
    <form
      id={FOCUS_TARGET_IDS.details}
      onSubmit={onSubmit}
      noValidate
      aria-labelledby={`${id}-title`}
      // A grid, because the fieldset below has no box to put space around.
      className={cn("grid grid-cols-1 gap-5 *:min-w-0", adding && "max-w-2xl")}
      data-testid="hr-employee-form"
    >
      <SectionHeader
        id={`${id}-title`}
        title={
          employee ? t("editTitle", { code: employee.code }) : t("addTitle")
        }
      />
      {/* Fixed while pending or uncertain, so a retry is the same command. */}
      <fieldset disabled={write.locked} className="contents">
        {adding ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <NameField parts={parts} />
              {/* With one workplace there is nothing to choose. */}
              {sites.length === 1 && access.sitesComplete !== false ? null : (
                <SiteField parts={parts} sites={sites} />
              )}
              <StartField parts={parts} />
              <ShiftField parts={parts} shifts={firstShift.shifts} />
              <CodeField parts={parts} />
            </div>
            <Disclosure
              label={t("more")}
              open={more || folded}
              onToggle={setMore}
              contentClassName="space-y-4"
              testId="hr-employee-more"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                {assignment}
                <AccountField parts={parts} />
              </div>
              <ContractFields parts={parts} />
              <ScheduleFields parts={parts} />
            </Disclosure>
          </>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <CodeField parts={parts} />
              <NameField parts={parts} />
              <AccountField parts={parts} />
            </div>
            <fieldset className="space-y-4 rounded-lg border border-border p-4">
              <legend className="px-1 text-sm font-semibold text-text">
                {t("employment")}
              </legend>
              <div className="grid gap-4 sm:grid-cols-2">
                {assignment}
                <SiteField parts={parts} sites={sites} />
                <StatusField parts={parts} />
                <StartField parts={parts} />
                <EndField parts={parts} />
              </div>
              <ContractFields parts={parts} />
            </fieldset>
            <fieldset
              id={FOCUS_TARGET_IDS.schedule}
              className="space-y-4 rounded-lg border border-border p-4"
            >
              <legend className="px-1 text-sm font-semibold text-text">
                {t("schedule")}
              </legend>
              <ScheduleFields parts={parts} />
            </fieldset>
          </>
        )}
      </fieldset>

      <div className="flex flex-wrap gap-3">
        <Button
          type="submit"
          disabled={write.locked || firstShift.pending}
          data-testid="hr-employee-save"
        >
          {write.pending ? form("submitting") : t("save")}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => onDone()}
          disabled={write.locked}
        >
          {form("cancel")}
        </Button>
      </div>
      {write.state.kind === "REFUSED" &&
      write.state.code === "LEAVE_ANNIVERSARY_CONFIRMATION_REQUIRED" ? (
        <Button
          type="button"
          variant="outline"
          disabled={write.locked}
          onClick={() => void send(true)}
        >
          {t("preserveLeaveAnniversary", {
            hireDate: draft.employmentStartDate,
            anniversary:
              baseline?.leaveServiceStartDate ??
              baseline?.employmentStartDate ??
              "",
          })}
        </Button>
      ) : null}
      <WriteFeedback
        state={write.state}
        onRetry={() => void write.retry().then(finish)}
      />
      {employee === undefined ? null : (
        <EmployeeHistory employeeId={employee.id} />
      )}
    </form>
  );
}
