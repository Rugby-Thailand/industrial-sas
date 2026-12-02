import { setRequestLocale } from "next-intl/server";
import { MoveScreen } from "@/features/finishedGoods/MoveScreen";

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
    <MoveScreen
      palletId={palletId}
      {...(warehouseId ? { requestedWarehouseId: warehouseId } : {})}
    />
  );
}
