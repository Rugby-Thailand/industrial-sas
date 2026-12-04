import { RouteMessages } from "@/i18n/RouteMessages";
import { ProductScreen } from "@/features/finishedGoods/ProductScreen";

export default async function Page({
  params,
  searchParams,
}: {
  readonly searchParams: Promise<{
    resumePalletId?: string;
    warehouseId?: string;
  }>;
  readonly params: Promise<{ locale: string; productId: string }>;
}) {
  const { locale, productId } = await params;
  const { resumePalletId, warehouseId } = await searchParams;
  return (
    <RouteMessages finishedGoodsWorkflow="product" locale={locale}>
      <ProductScreen
        productId={productId}
        {...(resumePalletId ? { resumePalletId } : {})}
        {...(warehouseId ? { requestedWarehouseId: warehouseId } : {})}
      />
    </RouteMessages>
  );
}
