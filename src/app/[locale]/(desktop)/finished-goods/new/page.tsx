import { RouteMessages } from "@/i18n/RouteMessages";
import { NewProductScreen } from "@/features/finishedGoods/NewProductScreen";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return (
    <RouteMessages finishedGoodsWorkflow="product" locale={locale}>
      <NewProductScreen />
    </RouteMessages>
  );
}
