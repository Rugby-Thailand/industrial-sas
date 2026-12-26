import { TeamTodayScreen } from "@/features/hr/team/TeamTodayScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="team" params={params}>
      <TeamTodayScreen />
    </RouteMessages>
  );
}
