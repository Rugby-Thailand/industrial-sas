import { HrFrozenPeriodsScreen } from "@/features/hr/FrozenPeriodsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";
export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="frozen" params={params}>
      <HrFrozenPeriodsScreen />
    </RouteMessages>
  );
}
