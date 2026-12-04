import { setRequestLocale } from "next-intl/server";
import { NewProductScreen } from "@/features/finishedGoods/NewProductScreen";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <NewProductScreen />;
}
