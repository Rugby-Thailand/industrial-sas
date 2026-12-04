import { RouteMessages } from "@/i18n/RouteMessages";
import { JobScanScreen } from "@/features/finishedGoods/jobScan/JobScanScreen";
export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string }>;
  readonly searchParams: Promise<{ warehouseId?: string }>;
}) {
  const { locale } = await params;
  const { warehouseId } = await searchParams;
  return (
    <RouteMessages finishedGoodsWorkflow="jobScan" locale={locale}>
      <JobScanScreen
        {...(warehouseId ? { requestedWarehouseId: warehouseId } : {})}
      />
    </RouteMessages>
  );
}
