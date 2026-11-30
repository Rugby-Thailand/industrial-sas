import { setRequestLocale } from "next-intl/server";

import { PurchaseRequestDetail } from "@/features/purchasing/PurchaseRequestDetail";

export default async function PurchaseRequestPage({
  params,
}: {
  readonly params: Promise<{ locale: string; requestId: string }>;
}) {
  const { locale, requestId } = await params;
  setRequestLocale(locale);
  return <PurchaseRequestDetail purchaseRequestId={requestId} />;
}
