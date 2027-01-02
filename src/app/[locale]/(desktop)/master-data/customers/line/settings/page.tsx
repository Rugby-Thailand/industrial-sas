import { setRequestLocale } from "next-intl/server";

import { LineSettingsScreen } from "@/features/customerLine/settings/LineSettingsScreen";

export default async function CustomerLineSettingsPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <LineSettingsScreen />;
}
