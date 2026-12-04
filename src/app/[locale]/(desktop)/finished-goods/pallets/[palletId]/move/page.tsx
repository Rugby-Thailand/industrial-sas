import { RouteMessages } from "@/i18n/RouteMessages";
import { MoveScreen } from "@/features/finishedGoods/MoveScreen";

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
    <RouteMessages finishedGoodsWorkflow="pallet" locale={locale}>
      <MoveScreen
        palletId={palletId}
        {...(warehouseId ? { requestedWarehouseId: warehouseId } : {})}
      />
    </RouteMessages>
  );
}
