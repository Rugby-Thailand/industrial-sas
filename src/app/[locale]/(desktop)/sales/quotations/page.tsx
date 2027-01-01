import { setRequestLocale } from "next-intl/server";

import { QuotationList } from "@/features/sales/QuotationList";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <QuotationList />;
}
