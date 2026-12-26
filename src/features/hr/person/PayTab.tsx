"use client";

import { PAYROLL_CODES } from "@/lib/navigationHr";

import { HrGate } from "../HrShared";
import { PersonPay, type PersonPayValue } from "../payroll/PersonPay";
import { useFreshAccess } from "../useFreshAccess";

/**
 * The Pay tab of a person's page, for members who may read payroll. Until a
 * recent sign-in it holds no amount and asks the server for none.
 */
export function PayTab({ employeeId }: { readonly employeeId: string }) {
  return (
    <HrGate code={PAYROLL_CODES.read}>
      <OwnAccess key={employeeId} employeeId={employeeId} />
    </HrGate>
  );
}

function OwnAccess({ employeeId }: { readonly employeeId: string }) {
  const access = useFreshAccess<PersonPayValue>(`pay:${employeeId}`);
  return (
    // The row of tabs draws the line that the lock has above it elsewhere.
    <div className="*:border-t-0">
      <PersonPay employeeId={employeeId} access={access} />
    </div>
  );
}
