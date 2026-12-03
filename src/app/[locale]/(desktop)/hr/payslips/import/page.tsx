import { HrPayslipImportScreen } from "@/features/hr/PayslipImportScreen";
import { RouteMessages } from "@/i18n/RouteMessages";
export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="payslipImport" params={params}>
      <HrPayslipImportScreen />
    </RouteMessages>
  );
}
