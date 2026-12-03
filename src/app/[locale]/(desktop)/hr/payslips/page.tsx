import { HrPayslipsScreen } from "@/features/hr/EmployeePayslipsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";
export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="payslips" params={params}>
      <HrPayslipsScreen />
    </RouteMessages>
  );
}
