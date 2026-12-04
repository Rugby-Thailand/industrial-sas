import { RouteMessages } from "@/i18n/RouteMessages";
import { PalletScreen } from "@/features/finishedGoods/PalletScreens";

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
      <PalletScreen
        palletId={palletId}
        view="measure"
        {...(warehouseId ? { requestedWarehouseId: warehouseId } : {})}
      />
    </RouteMessages>
  );
}
