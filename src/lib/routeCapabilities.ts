/**
 * Route capability manifest (UX-099): one typed view of each static
 * destination, derived from the navigation registry, with the adapters the
 * display (sidebar), search and shortcut (Home quick menu) surfaces need.
 *
 * Additive: callers still read their current sources. The parity tests in
 * routeCapabilities.test.ts hold this manifest equal to every separately
 * maintained copy (quick-menu catalog and permissions, sidebar menu, Back
 * inventory hubs/parents, message catalogs) before any caller switches.
 * Workflow state and navigation actions stay in the reviewed Back inventory.
 */
import {
  QUICK_MENU_BY_KEY,
  quickMenuPermissions,
  type QuickMenuBadge,
} from "../../convex/model/home/quickMenu";
import {
  effectiveDestinationPermissions,
  STATIC_DESTINATIONS,
  type StaticDestination,
  type StaticDestinationKey,
} from "./navigation";

export interface RouteCapability {
  readonly key: StaticDestinationKey;
  readonly kind: StaticDestination["kind"];
  readonly module: StaticDestination["module"];
  readonly href: string;
  readonly labelKey: string;
  /** Breadcrumb and safe header parent; undefined for a module hub. */
  readonly parent: StaticDestinationKey | undefined;
  /** Every grant the destination needs, the module entry grant included. */
  readonly permissions: readonly string[];
  readonly permissionMode: "ALL" | "ANY";
  readonly display: { readonly menu: boolean };
  readonly search: {
    readonly aliases: readonly string[];
    readonly needs: StaticDestination["needs"];
  };
  readonly shortcut:
    | { readonly pinnable: false }
    | {
        readonly pinnable: true;
        readonly permissions: readonly string[];
        readonly badge: QuickMenuBadge | undefined;
      };
}

function capabilityOf(entry: StaticDestination): RouteCapability {
  const shortcut = QUICK_MENU_BY_KEY.get(
    entry.key as Parameters<typeof QUICK_MENU_BY_KEY.get>[0],
  );
  return Object.freeze({
    key: entry.key,
    kind: entry.kind,
    module: entry.module,
    href: entry.href,
    labelKey: entry.labelKey,
    parent: entry.parent,
    permissions: effectiveDestinationPermissions(entry),
    permissionMode: entry.permissionMode ?? "ALL",
    display: { menu: entry.menu === true },
    search: { aliases: entry.aliases, needs: entry.needs },
    shortcut:
      shortcut === undefined
        ? { pinnable: false as const }
        : {
            pinnable: true as const,
            permissions: quickMenuPermissions(shortcut),
            badge: shortcut.badge,
          },
  });
}

export const ROUTE_CAPABILITIES: readonly RouteCapability[] = Object.freeze(
  STATIC_DESTINATIONS.map(capabilityOf),
);

/** Display adapter: menu destinations of a module, in registry order. */
export const menuCapabilities = (module: RouteCapability["module"]) =>
  ROUTE_CAPABILITIES.filter(
    (entry) => entry.module === module && entry.display.menu,
  );

/** Shortcut adapter: destinations Home may pin, in registry order. */
export const shortcutCapabilities = () =>
  ROUTE_CAPABILITIES.filter((entry) => entry.shortcut.pinnable);

/** Search adapter: every destination search may offer, with its aliases. */
export const searchCapabilities = () => ROUTE_CAPABILITIES;
