import { getTranslations, setRequestLocale } from "next-intl/server";

import { PageHeader } from "@/components/ui/PageHeader";
import { CustomerCatalogue } from "@/features/customers/CustomerList";
import { RouteMessages } from "@/i18n/RouteMessages";

export default async function CustomersPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Customers");
  return (
    <RouteMessages scope="(desktop)/master-data/customers" locale={locale}>
      <PageHeader
        title={t("title")}
        helpText={t("summary")}
        backFallbackHref={null}
      />
      {/* New customer sits in the catalogue toolbar, after the status filter. */}
      <CustomerCatalogue />
    </RouteMessages>
  );
}
