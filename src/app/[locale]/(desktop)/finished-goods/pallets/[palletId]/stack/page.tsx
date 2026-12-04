import { RouteMessages } from "@/i18n/RouteMessages";
import { StackScreen } from "@/features/finishedGoods/StackScreen";
export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string; palletId: string }>;
  readonly searchParams: Promise<{ warehouseId?: string }>;
}) {
  const { locale, palletId } = await params;
  const { warehouseId } = await searchParams;
  return (
    <RouteMessages finishedGoodsWorkflow="stack" locale={locale}>
      <StackScreen
        palletId={palletId}
        {...(warehouseId ? { requestedWarehouseId: warehouseId } : {})}
      />
    </RouteMessages>
  );
}
