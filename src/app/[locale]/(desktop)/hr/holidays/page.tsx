import { HrHolidaysScreen } from "@/features/hr/HolidaysScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="holidays" params={params}>
      <HrHolidaysScreen />
    </RouteMessages>
  );
}
