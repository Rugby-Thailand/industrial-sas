import { RouteMessages } from "@/i18n/RouteMessages";
import { PackageScanScreen } from "@/features/finishedGoods/PackageScanScreen";

export default async function PackageScanPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string }>;
  searchParams: Promise<{ unitId?: string; batchId?: string }>;
}) {
  const context = await searchParams;
  return (
    <RouteMessages finishedGoodsWorkflow="packageScan" params={params}>
      <PackageScanScreen
        {...(typeof context.unitId === "string"
          ? { unitId: context.unitId }
          : {})}
        {...(typeof context.batchId === "string"
          ? { batchId: context.batchId }
          : {})}
      />
    </RouteMessages>
  );
}
