import { setRequestLocale } from "next-intl/server";

import { NewPurchaseRequest } from "@/features/purchasing/PurchaseRequestForm";

export default async function NewPurchaseRequestPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <NewPurchaseRequest />;
}
