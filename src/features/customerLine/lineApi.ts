import { convexSiteOrigin } from "@/lib/convex/siteOrigin";

/**
 * Derives the full HTTPS webhook URL from `webhookPath` using `NEXT_PUBLIC_CONVEX_SITE_URL`,
 * falling back to the Convex deployment `.convex.site` host derived from `NEXT_PUBLIC_CONVEX_URL`.
 */
export function resolveLineWebhookUrl(
  webhookPath: string,
  options?: {
    readonly siteUrl?: string | undefined;
    readonly convexUrl?: string | undefined;
  },
): string {
  const normalizedPath = webhookPath.startsWith("/")
    ? webhookPath
    : `/${webhookPath}`;
  const origin = convexSiteOrigin(options?.siteUrl, options?.convexUrl);
  return origin ? `${origin}${normalizedPath}` : normalizedPath;
}
