import { setRequestLocale } from "next-intl/server";

import { LinkLineScreen } from "@/features/staffLine/LinkLineScreen";

export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string }>;
  readonly searchParams: Promise<{ ref?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { ref } = await searchParams;
  return <LinkLineScreen linkRef={typeof ref === "string" ? ref : ""} />;
}
