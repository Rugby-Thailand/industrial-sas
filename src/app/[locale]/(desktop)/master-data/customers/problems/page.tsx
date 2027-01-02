import { setRequestLocale } from "next-intl/server";

import { ProblemsScreen } from "@/features/customers/ProblemsScreen";
import { RouteMessages } from "@/i18n/RouteMessages";

export default async function CustomerProblemsPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <RouteMessages
      scope="(desktop)/master-data/customers/problems"
      locale={locale}
    >
      <ProblemsScreen />
    </RouteMessages>
  );
}
