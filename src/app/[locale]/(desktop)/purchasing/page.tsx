import { getTranslations, setRequestLocale } from "next-intl/server";

import { PageHeader } from "@/components/ui/PageHeader";
import { PurchasingHub } from "@/features/purchasing/PurchasingHub";

export default async function PurchasingPage({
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
        title={t("title")}
        helpText={t("summary")}
        backFallbackHref={null}
      />
      <PurchasingHub />
    </>
  );
}
