import { setRequestLocale } from "next-intl/server";
import { BatchLabelSheet } from "@/features/finishedGoods/BatchLabelSheet";

export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string; batchId: string }>;
  readonly searchParams: Promise<{ warehouseId?: string | string[] }>;
}) {
  const [{ locale, batchId }, query] = await Promise.all([
    params,
    searchParams,
  ]);
  setRequestLocale(locale);
  const requestedWarehouseId =
    typeof query.warehouseId === "string" && query.warehouseId.trim()
      ? query.warehouseId
      : undefined;
  return (
    <BatchLabelSheet
      batchId={batchId}
      requestedWarehouseId={requestedWarehouseId}
    />
  );
}
