import { HrProfileScreen } from "@/features/hr/ProfileScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="profile" params={params}>
      <HrProfileScreen />
    </RouteMessages>
  );
}
