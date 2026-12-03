import { HrNotificationsScreen } from "@/features/hr/NotificationsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";
export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="notifications" params={params}>
      <HrNotificationsScreen />
    </RouteMessages>
  );
}
