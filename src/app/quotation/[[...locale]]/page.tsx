import { setRequestLocale } from "next-intl/server";

import { CustomerQuotation } from "@/features/customerQuotation";
import { localeOf, type QuotationParams } from "./locale";

export default async function QuotationPage(props: QuotationParams) {
  setRequestLocale(await localeOf(props));
  return <CustomerQuotation />;
}
