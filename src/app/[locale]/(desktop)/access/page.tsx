import { setRequestLocale } from "next-intl/server";

import { AccessScreen } from "@/features/access";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <AccessScreen />;
}
