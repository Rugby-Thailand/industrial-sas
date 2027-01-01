import { setRequestLocale } from "next-intl/server";

import { QuotationScreen } from "@/features/sales/QuotationScreen";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string; quotationId: string }>;
}) {
  const { locale, quotationId } = await params;
  setRequestLocale(locale);
  return <QuotationScreen quotationId={quotationId} />;
}
