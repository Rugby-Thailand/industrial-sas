import { HrAnnouncementsScreen } from "@/features/hr/AnnouncementsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";
export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="announcements" params={params}>
      <HrAnnouncementsScreen />
    </RouteMessages>
  );
}
