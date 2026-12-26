import type { ComponentProps } from "react";

import { HR_CODES } from "@/lib/navigation";

import { EmployeeForm } from "./EmployeeForm";
import { HrGate } from "./HrShared";

/** The form that adds or changes an employee, for people who manage them. */
export function EmployeeEditingContent(
  props: ComponentProps<typeof EmployeeForm>,
) {
  return (
    <HrGate code={HR_CODES.peopleManage}>
      <EmployeeForm {...props} />
    </HrGate>
  );
}
