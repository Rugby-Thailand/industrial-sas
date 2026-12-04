import { RouteMessages } from "@/i18n/RouteMessages";
import { JobScanRecordsScreen } from "@/features/finishedGoods/jobScan/JobScanRecords";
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
    <RouteMessages finishedGoodsWorkflow="jobScanRecords" locale={locale}>
      <JobScanRecordsScreen
        {...(warehouseId ? { requestedWarehouseId: warehouseId } : {})}
      />
    </RouteMessages>
  );
}
