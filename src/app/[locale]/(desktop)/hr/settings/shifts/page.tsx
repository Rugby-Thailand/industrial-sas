import { HrShiftListScreen } from "@/features/hr/shifts/ShiftListScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="shifts" params={params}>
      <HrShiftListScreen />
    </RouteMessages>
  );
}
