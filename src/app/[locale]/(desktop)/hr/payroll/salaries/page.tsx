import { HrSalariesScreen } from "@/features/hr/payroll/SalariesScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="salaries" params={params}>
      <HrSalariesScreen />
    </RouteMessages>
  );
}
