import { HrEmployeesScreen } from "@/features/hr/EmployeesScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="employees" params={params}>
      <HrEmployeesScreen />
    </RouteMessages>
  );
}
