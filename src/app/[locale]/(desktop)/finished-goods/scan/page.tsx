import { setRequestLocale } from "next-intl/server";
import { warehouseScopeProps } from "@/lib/workspace/warehouseScopeParam";
import { JobScanScreen } from "@/features/finishedGoods/jobScan/JobScanScreen";
export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string }>;
  readonly searchParams?: Promise<{ warehouseId?: string | string[] }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  return <JobScanScreen {...warehouseScopeProps(query?.warehouseId)} />;
}
