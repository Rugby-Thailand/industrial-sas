import { RouteMessages } from "@/i18n/RouteMessages";
import { PackingScreen } from "@/features/finishedGoods/PackingScreen";

export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string; productId: string }>;
  readonly searchParams: Promise<{ draft?: string; warehouseId?: string }>;
}) {
  const [{ locale, productId }, query] = await Promise.all([
    params,
    searchParams,
  ]);
  const draftToken =
    typeof query.draft === "string" && /^[0-9a-f-]{36}$/.test(query.draft)
      ? query.draft
      : undefined;
  const requestedWarehouseId =
    typeof query.warehouseId === "string" && query.warehouseId.trim()
      ? query.warehouseId
      : undefined;
  return (
    <RouteMessages finishedGoodsWorkflow="packing" locale={locale}>
      <PackingScreen
        productId={productId}
        draftToken={draftToken}
        {...(requestedWarehouseId ? { requestedWarehouseId } : {})}
      />
    </RouteMessages>
  );
}
