import { HrPayslipsScreen } from "@/features/hr/EmployeePayslipsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";
export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; rowId: string }>;
}) {
  const { locale, rowId } = await params;
  return (
    <RouteMessages hrWorkflow="payslips" locale={locale}>
      <HrPayslipsScreen rowId={rowId} />
    </RouteMessages>
  );
}
