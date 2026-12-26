import { HrRequestsScreen } from "@/features/hr/requests/RequestsPage";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="requests" params={params}>
      <HrRequestsScreen />
    </RouteMessages>
  );
}
