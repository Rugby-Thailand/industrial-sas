import { HrOneRequestScreen } from "@/features/hr/requests/OneRequest";
import { RouteMessages } from "@/i18n/RouteMessages";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; requestId: string }>;
}) {
  const { locale, requestId } = await params;
  return (
    <RouteMessages hrWorkflow="requests" locale={locale}>
      <HrOneRequestScreen requestId={requestId} />
    </RouteMessages>
  );
}
