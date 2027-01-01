const originOf = (raw: string | undefined): URL | undefined => {
  const text = raw?.trim();
  if (!text) return undefined;
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
};

/**
 * The site address of Convex, where its HTTP routes are: the one that is set,
 * or else the `.convex.site` beside `NEXT_PUBLIC_CONVEX_URL`.
 */
export function convexSiteOrigin(
  siteUrl: string | undefined = process.env.NEXT_PUBLIC_CONVEX_SITE_URL,
  convexUrl: string | undefined = process.env.NEXT_PUBLIC_CONVEX_URL,
): string | undefined {
  const site = originOf(siteUrl);
  if (site) return site.origin;
  const cloud = originOf(convexUrl);
  if (!cloud) return undefined;
  cloud.hostname = cloud.hostname.replace(/\.convex\.cloud$/u, ".convex.site");
  return cloud.origin;
}
