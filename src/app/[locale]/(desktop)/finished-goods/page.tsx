import { RouteMessages } from "@/i18n/RouteMessages";
import { FinishedGoodsCatalogue } from "@/features/finishedGoods/FinishedGoodsCatalogue";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return (
    <RouteMessages finishedGoodsWorkflow="catalogue" locale={locale}>
      <FinishedGoodsCatalogue />
    </RouteMessages>
  );
}
