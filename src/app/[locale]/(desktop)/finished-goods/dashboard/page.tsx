import { RouteMessages } from "@/i18n/RouteMessages";
import { InventoryDashboardScreen } from "@/features/inventoryDashboard";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return (
    <RouteMessages finishedGoodsWorkflow="inventoryDashboard" locale={locale}>
      <InventoryDashboardScreen />
    </RouteMessages>
  );
}
