import { setRequestLocale } from "next-intl/server";
import { warehouseScopeProps } from "@/lib/workspace/warehouseScopeParam";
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
  return (
    <BatchLabelSheet
      batchId={batchId}
      {...warehouseScopeProps(query.warehouseId)}
    />
  );
}
