import { cn } from "@/lib/utils";

/**
 * Row geometry shared by every sidebar menu row: search, destinations and
 * submenu toggles. With the list's gap a row takes 44px on a touch screen, so
 * a long menu scrolls little. Rows pad when expanded. On the icon rail each row is a
 * 48px square centred on the rail, like the warehouse button, so the current
 * destination's filled square lines up with every other icon.
 */
export function sidebarRowClassName(
  collapsed: boolean,
  ...extra: Parameters<typeof cn>
): string {
  return cn(
    "min-h-10 gap-2.5 rounded-lg text-sm font-normal group-data-[collapsible=icon]:justify-center data-active:shadow-[inset_0_0_0_1px_var(--color-border-strong)] dense:min-h-9 [&>svg]:size-[18px]",
    collapsed
      ? "justify-center group-data-[collapsible=icon]:size-12!"
      : "px-2.5 data-active:border-l-[3px] data-active:border-l-link data-active:pl-2",
    ...extra,
  );
}
