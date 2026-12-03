import { HrPeriodDetailScreen } from "@/features/hr/PeriodDetailScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; periodId: string }>;
}) {
  const { locale, periodId } = await params;
  return (
    <RouteMessages hrWorkflow="period" locale={locale}>
      <HrPeriodDetailScreen periodId={periodId} />
    </RouteMessages>
  );
}
