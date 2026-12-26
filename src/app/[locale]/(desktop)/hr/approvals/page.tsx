import { ApprovalsScreen } from "@/features/hr/approvals/ApprovalsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  return (
    <RouteMessages hrWorkflow="approvals" params={params}>
      <ApprovalsScreen />
    </RouteMessages>
  );
}
