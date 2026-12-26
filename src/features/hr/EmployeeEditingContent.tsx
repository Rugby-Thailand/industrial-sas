import type { ComponentProps } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { HR_CODES } from "@/lib/navigation";

import { EmployeeForm, type EmployeeRecord } from "./EmployeeForm";
import { EmployeeProfileSections } from "./EmployeeProfileSections";
import { EmployeeSummary } from "./EmployeeSummary";
import { HrGate } from "./HrShared";

/** The form for people who manage employees, the same facts for readers. */
export function EmployeeEditingContent({
  employee,
  ...formProps
}: Omit<ComponentProps<typeof EmployeeForm>, "employee"> & {
  readonly employee: EmployeeRecord | null;
}) {
  const canManage = useHrCan(HR_CODES.peopleManage);
  if (employee === null)
    return (
      <HrGate code={HR_CODES.peopleManage}>
        <EmployeeForm {...formProps} />
      </HrGate>
    );
  return (
    <div className="space-y-4">
      {canManage ? (
        <EmployeeForm employee={employee} {...formProps} />
      ) : (
        <EmployeeSummary
          employee={employee}
          onDone={() => formProps.onDone()}
        />
      )}
      <EmployeeProfileSections employeeId={employee.id} />
    </div>
  );
}
