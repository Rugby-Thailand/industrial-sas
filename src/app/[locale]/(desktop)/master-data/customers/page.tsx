import { getTranslations, setRequestLocale } from "next-intl/server";

import { PageHeader } from "@/components/ui/PageHeader";
import { CustomerCatalogue } from "@/features/customers/CustomerList";

export default async function CustomersPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Customers");
  return (
    <>
      <PageHeader
        title={t("title")}
        helpText={t("summary")}
        backFallbackHref={null}
      />
      {/* New customer sits in the catalogue toolbar, after the status filter. */}
      <CustomerCatalogue />
    </>
  );
}
