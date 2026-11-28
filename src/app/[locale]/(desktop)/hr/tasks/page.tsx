import { setRequestLocale } from "next-intl/server";

import { HrTasksScreen } from "@/features/hr/HrAssistant";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <HrTasksScreen />;
}
