import { redirect } from "next/navigation";

import { ROUTES } from "@/lib/navigation";

/** The month grid became the week on the Shifts page; old links keep working. */
export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  const query = new URLSearchParams(
    Object.entries(await searchParams).flatMap(([key, value]) =>
      (Array.isArray(value) ? value : [value]).flatMap((item) =>
        item === undefined ? [] : [[key, item]],
      ),
    ),
  ).toString();
  redirect(`/${locale}${ROUTES.hrShifts}${query === "" ? "" : `?${query}`}`);
}
