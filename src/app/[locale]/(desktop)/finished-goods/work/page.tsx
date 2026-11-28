import { setRequestLocale } from "next-intl/server";
import { OpenWorkScreen } from "@/features/finishedGoods/OpenWorkScreen";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <OpenWorkScreen />;
}
