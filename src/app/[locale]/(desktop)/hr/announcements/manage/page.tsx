import { HrAnnouncementManageScreen } from "@/features/hr/AnnouncementManageScreen";
import { RouteMessages } from "@/i18n/RouteMessages";
export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="announcementManage" params={params}>
      <HrAnnouncementManageScreen />
    </RouteMessages>
  );
}
