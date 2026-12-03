import { HrTodayScreen } from "@/features/hr/TodayScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="today" params={params}>
      <HrTodayScreen />
    </RouteMessages>
  );
}
