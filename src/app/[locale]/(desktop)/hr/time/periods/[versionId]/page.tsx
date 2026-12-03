import { HrFrozenPeriodDetailScreen } from "@/features/hr/FrozenPeriodsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";
export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; versionId: string }>;
}) {
  const { locale, versionId } = await params;
  return (
    <RouteMessages hrWorkflow="frozen" locale={locale}>
      <HrFrozenPeriodDetailScreen versionId={versionId} />
    </RouteMessages>
  );
}
