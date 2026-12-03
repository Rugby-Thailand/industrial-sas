import { HrShortcutCustomizeScreen } from "@/features/hr/ShortcutCustomizeScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="shortcuts" params={params}>
      <HrShortcutCustomizeScreen />
    </RouteMessages>
  );
}
