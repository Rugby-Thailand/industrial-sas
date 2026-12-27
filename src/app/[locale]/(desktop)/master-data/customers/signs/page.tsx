import { setRequestLocale } from "next-intl/server";

import { SignsScreen } from "@/features/customers/SignsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default async function CustomerSignsPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <RouteMessages
      scope="(desktop)/master-data/customers/signs"
      locale={locale}
    >
      <SignsScreen />
    </RouteMessages>
  );
}
