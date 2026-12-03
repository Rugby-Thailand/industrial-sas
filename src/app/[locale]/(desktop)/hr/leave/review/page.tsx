import { HrLeaveReviewScreen } from "@/features/hr/LeaveReviewScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="leave" params={params}>
      <HrLeaveReviewScreen />
    </RouteMessages>
  );
}
