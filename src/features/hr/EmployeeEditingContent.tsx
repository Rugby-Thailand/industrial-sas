import type { ComponentProps } from "react";

import { EmployeeForm, type EmployeeRecord } from "./EmployeeForm";
import { EmployeeProfileSections } from "./EmployeeProfileSections";

export function EmployeeEditingContent({
  employee,
  ...formProps
}: Omit<ComponentProps<typeof EmployeeForm>, "employee"> & {
  readonly employee: EmployeeRecord | null;
}) {
  if (employee === null) return <EmployeeForm {...formProps} />;
  return (
    <div className="space-y-4">
      <EmployeeForm employee={employee} {...formProps} />
      <EmployeeProfileSections employeeId={employee.id} />
    </div>
  );
}
