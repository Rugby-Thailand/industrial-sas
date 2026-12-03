import { HrSettingsScreen } from "@/features/hr/SettingsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="settings" params={params}>
      <HrSettingsScreen />
    </RouteMessages>
  );
}
