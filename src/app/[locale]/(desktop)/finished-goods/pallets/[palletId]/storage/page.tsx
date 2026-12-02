import { setRequestLocale } from "next-intl/server";
import { PalletScreen } from "@/features/finishedGoods/PalletScreens";

export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string; palletId: string }>;
  readonly searchParams: Promise<{ warehouseId?: string }>;
}) {
  const { locale, palletId } = await params;
  setRequestLocale(locale);
  const { warehouseId } = await searchParams;
  return (
    <PalletScreen
      palletId={palletId}
      view="storage"
      {...(warehouseId ? { requestedWarehouseId: warehouseId } : {})}
    />
  );
}
