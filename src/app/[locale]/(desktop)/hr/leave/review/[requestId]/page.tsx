import { HrLeaveReviewDetailScreen } from "@/features/hr/LeaveReviewScreen";
import { RouteMessages } from "@/i18n/RouteMessages";
export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; requestId: string }>;
}) {
  const { locale, requestId } = await params;
  return (
    <RouteMessages hrWorkflow="leave" locale={locale}>
      <HrLeaveReviewDetailScreen requestId={requestId} />
    </RouteMessages>
  );
}
