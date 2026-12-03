import { getTranslations, setRequestLocale } from "next-intl/server";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageLocationsCatalogue } from "@/features/storageLayouts/StorageLocationCatalogue";

export default async function StorageLocationsPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("StorageLayouts");
  return (
    <>
      <PageHeader title={t("storageLocations")} backFallbackHref={null} />
      <StorageLocationsCatalogue />
    </>
  );
}
