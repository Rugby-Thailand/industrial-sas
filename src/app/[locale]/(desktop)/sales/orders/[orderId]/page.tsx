import { setRequestLocale } from "next-intl/server";

import { OrderScreen } from "@/features/sales/orders/OrderScreen";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; orderId: string }>;
}) {
  const { locale, orderId } = await params;
  setRequestLocale(locale);
  return <OrderScreen orderId={orderId} />;
}
