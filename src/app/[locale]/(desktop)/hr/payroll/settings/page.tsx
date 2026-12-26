import { HrPayrollSettingsScreen } from "@/features/hr/payroll/PayrollSettingsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="payrollSettings" params={params}>
      <HrPayrollSettingsScreen />
    </RouteMessages>
  );
}
