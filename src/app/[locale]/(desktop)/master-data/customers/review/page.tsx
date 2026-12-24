import { setRequestLocale } from "next-intl/server";

import { CustomerReviewQueue } from "@/features/customers/CustomerReviewQueue";
import { RouteMessages } from "@/i18n/RouteMessages";

export default async function CustomerReviewPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <RouteMessages scope="(desktop)/master-data/customers" locale={locale}>
      <CustomerReviewQueue />
    </RouteMessages>
  );
}
