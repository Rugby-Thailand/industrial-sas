import type { SearchOutcome, SearchRequest } from "./app";

/** Only types are imported: server code and credentials never enter this bundle. */
export async function interpretAiSearch(
  args: SearchRequest,
  tokens: { readonly session: string; readonly convex: string },
) {
  const response = await fetch(
    new URL("/api/ai/search", window.location.origin),
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokens.session}`,
        "x-convex-token": tokens.convex,
      },
      body: JSON.stringify(args),
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  if (response.status === 401 || response.status === 403)
    return { ok: false as const };
  if (response.status === 422)
    return {
      ok: true as const,
      value: { ok: false as const, code: "QUERY_INVALID" as const },
    };
  if (!response.ok) throw new Error("AI search request failed.");
  const data = (await response.json()) as SearchOutcome | null;
  if (!data) throw new Error("AI search response missing.");
  return data as Extract<SearchOutcome, { ok: true }>;
}
