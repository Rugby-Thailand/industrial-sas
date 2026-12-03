import { HrPeriodsScreen } from "@/features/hr/PeriodsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="periods" params={params}>
      <HrPeriodsScreen />
    </RouteMessages>
  );
}
