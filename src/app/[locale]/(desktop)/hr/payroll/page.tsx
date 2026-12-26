import { HrPayrollScreen } from "@/features/hr/payroll/PayrollScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="payroll" params={params}>
      <HrPayrollScreen />
    </RouteMessages>
  );
}
