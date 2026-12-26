import { HrLeaveReviewScreen } from "@/features/hr/approvals/LeaveReview";
import { RouteMessages } from "@/i18n/RouteMessages";
export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; requestId: string }>;
}) {
  const { locale, requestId } = await params;
  return (
    <RouteMessages hrWorkflow="approvals" locale={locale}>
      <HrLeaveReviewScreen requestId={requestId} />
    </RouteMessages>
  );
}
