import { setRequestLocale } from "next-intl/server";

import { CustomerLinePlaceholder } from "@/features/customerLine/CustomerLinePlaceholder";

export default async function CustomerLineSettingsPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <CustomerLinePlaceholder page="settings" />;
}
