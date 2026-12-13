import { setRequestLocale } from "next-intl/server";

import { MyLineScreen } from "@/features/staffLine/MyLineScreen";

export default async function Page({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <MyLineScreen />;
}
