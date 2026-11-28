import { setRequestLocale } from "next-intl/server";
import { warehouseScopeProps } from "@/lib/workspace/warehouseScopeParam";
import { PackingScreen } from "@/features/finishedGoods/PackingScreen";
export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string; batchId: string }>;
  readonly searchParams?: Promise<{ warehouseId?: string | string[] }>;
}) {
  const [{ locale, batchId }, query] = await Promise.all([
    params,
    searchParams,
  ]);
  setRequestLocale(locale);
  return (
    <PackingScreen
      batchId={batchId}
      {...warehouseScopeProps(query?.warehouseId)}
    />
  );
}
