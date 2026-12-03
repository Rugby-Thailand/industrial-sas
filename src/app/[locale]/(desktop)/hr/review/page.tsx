import { HrReviewScreen } from "@/features/hr/ReviewScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="review" params={params}>
      <HrReviewScreen />
    </RouteMessages>
  );
}
