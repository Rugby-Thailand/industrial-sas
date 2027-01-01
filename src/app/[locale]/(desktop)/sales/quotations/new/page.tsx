import { setRequestLocale } from "next-intl/server";

import { NewQuotation } from "@/features/sales/NewQuotation";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <NewQuotation />;
}
