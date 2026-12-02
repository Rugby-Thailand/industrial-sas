import { setRequestLocale } from "next-intl/server";
import { StackScreen } from "@/features/finishedGoods/StackScreen";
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
    <StackScreen
      palletId={palletId}
      {...(warehouseId ? { requestedWarehouseId: warehouseId } : {})}
    />
  );
}
