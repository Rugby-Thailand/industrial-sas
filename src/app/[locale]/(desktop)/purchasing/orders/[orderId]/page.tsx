import { setRequestLocale } from "next-intl/server";

import { PurchaseOrderDetail } from "@/features/purchasing/PurchaseOrderDetail";

export default async function PurchaseOrderPage({
  params,
}: {
  readonly params: Promise<{ locale: string; orderId: string }>;
}) {
  const { locale, orderId } = await params;
  setRequestLocale(locale);
  return <PurchaseOrderDetail orderId={orderId} />;
}
