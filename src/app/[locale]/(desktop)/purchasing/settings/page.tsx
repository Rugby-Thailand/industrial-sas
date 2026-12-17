import { getTranslations, setRequestLocale } from "next-intl/server";

import { PageHeader } from "@/components/ui/PageHeader";
import { PurchasingSettings } from "@/features/purchasing/PurchasingSettings";
import { ROUTES } from "@/lib/navigation";

export default async function PurchasingSettingsPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Purchasing");
  return (
    <>
      <PageHeader
        title={t("settings.title")}
        helpText={t("settings.summary")}
        breadcrumbs={[{ label: t("title"), href: ROUTES.purchasing }]}
        backFallbackHref={ROUTES.purchasing}
      />
      <PurchasingSettings />
    </>
  );
}
