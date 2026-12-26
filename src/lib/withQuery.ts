export type SearchParams = Readonly<
  Record<string, string | readonly string[] | undefined>
>;

/** A path with a page's `searchParams`, for a redirect that keeps them. */
export function withQuery(path: string, params: SearchParams): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    for (const item of value === undefined ? [] : [value].flat())
      query.append(key, item as string);
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
