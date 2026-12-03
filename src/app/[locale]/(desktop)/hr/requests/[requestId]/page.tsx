import { HrRequestDetailScreen } from "@/features/hr/RequestsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; requestId: string }>;
}) {
  const { locale, requestId } = await params;
  return (
    <RouteMessages hrWorkflow="requests" locale={locale}>
      <HrRequestDetailScreen requestId={requestId} />
    </RouteMessages>
  );
}
