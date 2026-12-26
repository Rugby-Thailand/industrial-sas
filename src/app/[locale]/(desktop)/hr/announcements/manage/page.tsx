import { redirect } from "next/navigation";

import { ROUTES } from "@/lib/navigation";
import { withQuery, type SearchParams } from "@/lib/withQuery";

/** Managing moved onto the News page. Old links keep working. */
export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string }>;
  readonly searchParams: Promise<SearchParams>;
}) {
  const { locale } = await params;
  redirect(
    withQuery(`/${locale}${ROUTES.hrAnnouncements}`, await searchParams),
  );
}
