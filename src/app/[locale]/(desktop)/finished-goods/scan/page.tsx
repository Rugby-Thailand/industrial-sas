import { setRequestLocale } from "next-intl/server";
import { JobScanScreen } from "@/features/finishedGoods/jobScan/JobScanScreen";
export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string }>;
  readonly searchParams: Promise<{ warehouseId?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { warehouseId } = await searchParams;
  return (
    <JobScanScreen
      {...(warehouseId ? { requestedWarehouseId: warehouseId } : {})}
    />
  );
}
