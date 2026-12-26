import { setRequestLocale } from "next-intl/server";

import { HrIndexRedirect } from "@/components/shell/HrIndexRedirect";

export default async function HrIndexPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <HrIndexRedirect />;
}
