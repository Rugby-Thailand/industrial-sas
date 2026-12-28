import { setRequestLocale } from "next-intl/server";

import { DriverApp } from "@/features/driver";
import type { AppLocale } from "@/i18n/routing";

export default async function DriverPage({
  params,
}: {
  readonly params: Promise<{ locale: string }>;
}) {
  setRequestLocale((await params).locale as AppLocale);
  return <DriverApp />;
}
