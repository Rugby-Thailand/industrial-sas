import { setRequestLocale } from "next-intl/server";

import { NewOrder } from "@/features/sales/orders/NewOrder";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <NewOrder />;
}
