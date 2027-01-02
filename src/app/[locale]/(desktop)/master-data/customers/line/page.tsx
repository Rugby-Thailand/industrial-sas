import { setRequestLocale } from "next-intl/server";

import { ChatsScreen } from "@/features/customerLine/ChatsScreen";

export default async function CustomerLinePage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ChatsScreen />;
}
