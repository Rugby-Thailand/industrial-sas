import { RouteMessages } from "@/i18n/RouteMessages";
import { ProductScreen } from "@/features/finishedGoods/ProductScreen";

export default async function Page({
  params,
  searchParams,
}: {
  readonly searchParams: Promise<{ warehouseId?: string }>;
  readonly params: Promise<{ locale: string; productId: string }>;
}) {
  const { locale, productId } = await params;
  const { warehouseId } = await searchParams;
  return (
    <RouteMessages finishedGoodsWorkflow="product" locale={locale}>
      <ProductScreen
        productId={productId}
        {...(warehouseId ? { requestedWarehouseId: warehouseId } : {})}
      />
    </RouteMessages>
  );
}
