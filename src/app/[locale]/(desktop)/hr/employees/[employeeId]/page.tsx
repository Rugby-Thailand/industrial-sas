import { HrPersonScreen } from "@/features/hr/person/PersonScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; employeeId: string }>;
}) {
  const { locale, employeeId } = await params;
  return (
    <RouteMessages hrWorkflow="person" locale={locale}>
      <HrPersonScreen key={employeeId} employeeId={employeeId} />
    </RouteMessages>
  );
}
