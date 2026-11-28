import { setRequestLocale } from "next-intl/server";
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
  const requestedWarehouseId =
    typeof query?.warehouseId === "string" && query.warehouseId.trim()
      ? query.warehouseId
      : undefined;
  return (
    <JobScanScreen
      {...(requestedWarehouseId ? { requestedWarehouseId } : {})}
    />
  );
}
