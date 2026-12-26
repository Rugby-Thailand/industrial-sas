import {
  activeNavigationItem,
  HOME_ITEM,
  type NavigationItem,
} from "@/lib/navigation";

/**
 * Both the locale landing route and the installed app open Home.
 */
export const START_HREF = HOME_ITEM.href;

export type PageRecovery =
  /** The nearest permitted menu page above the failed one: its place and way out. */
  | { readonly kind: "HUB"; readonly item: NavigationItem }
  /** The page the start route opens for this member, named because they can open it. */
  | { readonly kind: "START"; readonly item: NavigationItem }
  /** Access is not known yet: the common Home route. */
  | { readonly kind: "NEUTRAL"; readonly href: string };

/**
 * Where a page that failed to load can safely send the member, chosen from
 * their own permitted menu (`visible`), so it never names a page that would
 * redirect them back into the failure. Never the failed page itself: a
 * failing start page offers retry only (the sidebar still lists the rest).
 */
export function pageRecovery(
  pathname: string,
  visible: readonly NavigationItem[],
  settled: boolean,
  preferredHubHref?: string,
): PageRecovery | undefined {
  const others = visible
    .map((item) => ({ item, path: item.href.split("?", 1)[0] ?? item.href }))
    .filter(({ path }) => path !== pathname);
  const hubHref = activeNavigationItem(
    pathname,
    others.map(({ item, path }) => ({ ...item, href: path })),
  )?.href;
  const hubs = others.filter(({ path }) => path === hubHref);
  const hub = (
    hubs.find(({ item }) => item.href === preferredHubHref) ?? hubs[0]
  )?.item;
  if (hub !== undefined) return { kind: "HUB", item: hub };
  if (pathname === START_HREF) return undefined;
  if (!settled) return { kind: "NEUTRAL", href: START_HREF };
  if (visible.length === 0) return undefined;
  return {
    kind: "START",
    item: HOME_ITEM,
  };
}
