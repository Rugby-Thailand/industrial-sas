import { setRequestLocale } from "next-intl/server";

import { OrderList } from "@/features/sales/orders/OrderList";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <OrderList />;
}
