import { HrRosterScreen } from "@/features/hr/ShiftsRoster";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="shifts" params={params}>
      <HrRosterScreen />
    </RouteMessages>
  );
}
