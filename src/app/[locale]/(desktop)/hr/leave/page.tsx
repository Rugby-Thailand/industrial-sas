import { HrLeaveScreen } from "@/features/hr/LeaveScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="leave" params={params}>
      <HrLeaveScreen />
    </RouteMessages>
  );
}
