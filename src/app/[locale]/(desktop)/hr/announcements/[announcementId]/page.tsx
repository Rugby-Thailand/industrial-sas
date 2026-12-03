import { HrAnnouncementDetailScreen } from "@/features/hr/AnnouncementsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";
export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; announcementId: string }>;
}) {
  const { locale, announcementId } = await params;
  return (
    <RouteMessages hrWorkflow="announcements" locale={locale}>
      <HrAnnouncementDetailScreen announcementId={announcementId} />
    </RouteMessages>
  );
}
