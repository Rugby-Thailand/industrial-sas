import { redirect } from "next/navigation";

import { ROUTES } from "@/lib/navigation";
import { withQuery, type SearchParams } from "@/lib/withQuery";

/** A link to one notice, as LINE and notifications send it, opens it in the list. */
export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string; announcementId: string }>;
  readonly searchParams: Promise<SearchParams>;
}) {
  const { locale, announcementId } = await params;
  redirect(
    withQuery(`/${locale}${ROUTES.hrAnnouncements}`, {
      ...(await searchParams),
      notice: announcementId,
    }),
  );
}
