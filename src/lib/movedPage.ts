import { redirect } from "next/navigation";

/** What Next gives a page of an address that moved. */
export interface MovedPage {
  readonly params: Promise<{ locale: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * Sends an old address on to the page that does its work now, with its
 * language and query. `to` may read the query and change it. The browser
 * keeps the hash.
 */
export async function moved(
  { params, searchParams }: MovedPage,
  to: (query: URLSearchParams) => string,
): Promise<never> {
  const { locale } = await params;
  const query = new URLSearchParams(
    Object.entries(await searchParams).flatMap(([key, value]) =>
      [value]
        .flat()
        .flatMap((item) => (item === undefined ? [] : [[key, item]])),
    ),
  );
  const path = to(query);
  redirect(`/${locale}${path}${query.size === 0 ? "" : `?${query}`}`);
}
