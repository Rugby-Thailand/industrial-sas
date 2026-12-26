import { Spinner } from "@/components/ui/spinner";
import {
  ChevronDown,
  ChevronRight,
  CloudOff,
  House,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type RefObject } from "react";

import { CountPill, useEntryCount } from "@/components/shell/entryCounts";
import { NavigationPendingIndicator } from "@/components/shell/NavigationPendingIndicator";
import { SidebarNavigationLink } from "@/components/shell/SidebarNavigationLink";
import {
  activeMenuItem,
  groupSidebarItems,
  menuLabelKey,
  type SidebarEntry,
} from "@/components/shell/sidebarEntries";
import { sidebarRowClassName } from "@/components/shell/sidebarRow";
import { useContentBelow } from "@/components/shell/useContentBelow";
import { useVisibleNavigation } from "@/components/shell/useVisibleNavigation";
import { usePinnedSidebarMenus } from "@/components/shell/usePinnedSidebarMenus";
import { useConnectionStall } from "@/components/system/connectionStall";
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { usePathname } from "@/i18n/navigation";
import { useQueryParams } from "@/lib/deepLink";
import {
  HOME_ITEM,
  isActivePath,
  PURCHASING_NAVIGATION,
  ROUTES,
  type NavigationItem,
} from "@/lib/navigation";
import { cn } from "@/lib/utils";

/** Every destination row and submenu toggle, nested rows included. */
const MENU_ROW_SELECTOR = "[data-sidebar=menu-item]";

interface RowProps {
  readonly activeKey: string | undefined;
  readonly collapsed: boolean;
  /** The mobile drawer's handoff for a chosen destination (see the link). */
  readonly onNavigate: ((href: string) => void) | undefined;
}

/**
 * The permitted destinations, by section. Only granted items are grouped, and
 * the most specific matching destination is the current page.
 */
export function SidebarNavigation({
  id,
  collapsed,
  onNavigate,
}: {
  readonly id: string;
  readonly collapsed: boolean;
  readonly onNavigate?: (href: string) => void;
}) {
  const t = useTranslations("Navigation");
  const pathname = usePathname();
  const params = useQueryParams();
  const labelPrefix = useId();
  const { sections, settled, showHome } = useVisibleNavigation();
  const { items: quickMenus, settled: quickMenusSettled } =
    usePinnedSidebarMenus(showHome);
  const purchasing = sections.find(
    (section) => section.labelKey === PURCHASING_NAVIGATION.labelKey,
  );
  const onPurchasing =
    purchasing !== undefined && isActivePath(pathname, ROUTES.purchasing);
  const navigationLoading = !settled && sections.length === 0;
  // A stalled connection is announced by the shell's notice; the menu's
  // placeholder then says when it fills, quietly and without motion.
  const waiting = useConnectionStall() !== null;
  const activeKey = isActivePath(pathname, HOME_ITEM.href)
    ? HOME_ITEM.key
    : activeMenuItem(pathname, params.get("view"), sections)?.key;
  // Canonical rows own the current-page marker when a pinned shortcut points to the same page.
  const quickActiveKey =
    activeKey === undefined && pathname === ROUTES.purchasingNewRequest
      ? quickMenus.find((item) => item.href === pathname)?.key
      : undefined;
  const purchasingLocation =
    onPurchasing && activeKey === undefined && quickActiveKey === undefined;
  const row: RowProps = { activeKey, collapsed, onNavigate };
  const { isMobile, openMobile } = useSidebar();
  const contentRef = useRef<HTMLDivElement>(null);
  const marked =
    activeKey ??
    quickActiveKey ??
    (purchasingLocation ? PURCHASING_NAVIGATION.labelKey : undefined);
  // Reveal on each opening of the drawer, including reopening during the
  // closing animation, and beside the page whenever another row becomes the
  // current one; once grants settle, so that row and its submenu are final.
  const drawer = openMobile ? "drawer" : undefined;
  useRevealActiveRow(
    contentRef,
    isMobile ? drawer : marked,
    settled && quickMenusSettled && marked !== undefined,
  );
  // Measured against the last destination row, not the padded list box.
  const contentBelow = useContentBelow(contentRef, MENU_ROW_SELECTOR);

  return (
    <nav
      id={id}
      tabIndex={-1}
      aria-label={t("primary")}
      className="relative flex min-h-0 flex-1 flex-col"
    >
      <SidebarContent
        ref={contentRef}
        // The overflow strip below supplies the rest of the bottom gap.
        className={cn("gap-3.5 px-3 pt-2.5 pb-2", collapsed && "px-2 pb-4")}
      >
        {showHome && (
          <SidebarMenu aria-label={t("home")}>
            <NavigationLeaf item={HOME_ITEM} Icon={House} {...row} />
          </SidebarMenu>
        )}
        {quickMenus.length > 0 && (
          <SidebarMenu aria-label={t("quickMenus")}>
            <NavigationSubmenu
              {...row}
              activeKey={quickActiveKey}
              shortcuts
              entry={{
                kind: "submenu",
                labelKey: "quickMenus",
                Icon: Zap,
                items: quickMenus,
              }}
            />
          </SidebarMenu>
        )}
        {navigationLoading ? (
          <p
            key={waiting ? "waiting" : "loading"}
            {...(waiting ? {} : { role: "status" })}
            className={
              collapsed
                ? "flex justify-center px-2 py-4 text-muted"
                : "px-3 py-4 text-sm text-muted"
            }
            data-testid="sidebar-navigation-loading"
          >
            {collapsed ? (
              waiting ? (
                <CloudOff aria-hidden="true" className="size-4" />
              ) : (
                <Spinner aria-hidden="true" className="size-4" />
              )
            ) : null}
            <span className={collapsed ? "sr-only" : undefined}>
              {t(waiting ? "waitingNavigation" : "loadingNavigation")}
            </span>
          </p>
        ) : null}
        {sections.map((section) => {
          const labelId = `${labelPrefix}-${section.labelKey}`;
          const standalone =
            section.labelKey === "customers" ||
            section.labelKey === PURCHASING_NAVIGATION.labelKey;
          return (
            <SidebarGroup
              data-module-menu=""
              key={section.labelKey}
              className="p-0 [&+&]:border-t [&+&]:border-sidebar-border [&+&]:pt-3"
            >
              <SidebarGroupLabel
                id={labelId}
                className={
                  collapsed || standalone
                    ? "sr-only"
                    : "mb-1 px-2.5 text-[11px] font-semibold tracking-wider text-muted uppercase"
                }
              >
                {t(section.labelKey)}
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-1" aria-labelledby={labelId}>
                  {groupSidebarItems(section.items).map((entry) =>
                    entry.kind === "submenu" ? (
                      <NavigationSubmenu
                        key={entry.labelKey}
                        entry={entry}
                        currentLocation={
                          purchasingLocation &&
                          entry.labelKey === PURCHASING_NAVIGATION.labelKey
                        }
                        {...row}
                      />
                    ) : (
                      <NavigationLeaf
                        key={entry.item.key}
                        item={entry.item}
                        Icon={entry.Icon}
                        gap={entry.gap === true}
                        {...row}
                      />
                    ),
                  )}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}
      </SidebarContent>
      {collapsed ? null : (
        // More destinations below: an edge line and a chevron in their own
        // reserved strip under the list. Nothing covers a row, so every label
        // keeps its full contrast and every row stays tappable.
        <div
          aria-hidden="true"
          data-testid="sidebar-overflow-cue"
          data-visible={contentBelow}
          className={cn(
            "pointer-events-none mx-4 flex h-6 shrink-0 items-center justify-center border-t text-muted transition-[border-color,opacity] duration-200 motion-reduce:transition-none",
            contentBelow
              ? "border-sidebar-border opacity-100"
              : "border-transparent opacity-0",
          )}
        >
          <ChevronDown className="size-4" />
        </div>
      )}
    </nav>
  );
}

/**
 * Scrolls the current page's row into the menu's visible area once per
 * `occasion`, after `ready`; no occasion means the menu is closed. It sets only
 * the menu's own `scrollTop`, so the page never scrolls and focus never moves.
 * A row already in view is left where it is, and any wheel, touch, pointer or
 * key input in the menu before the reveal hands control to the user.
 */
function useRevealActiveRow(
  containerRef: RefObject<HTMLElement | null>,
  occasion: string | undefined,
  ready: boolean,
) {
  const done = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (occasion === undefined) {
      done.current = undefined;
      return;
    }
    const container = containerRef.current;
    if (!container || done.current === occasion) return;
    const takeOver = () => {
      done.current = occasion;
    };
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const type of inputs)
      container.addEventListener(type, takeOver, { passive: true });
    let frame: number | undefined;
    if (ready)
      frame = requestAnimationFrame(() => {
        if (done.current === occasion) return;
        done.current = occasion;
        const row = container.querySelector<HTMLElement>(
          '[aria-current="page"], [aria-current="location"]',
        );
        if (!row) return;
        const box = container.getBoundingClientRect();
        const target = row.getBoundingClientRect();
        if (target.top >= box.top && target.bottom <= box.bottom) return;
        const centred =
          container.scrollTop +
          (target.top - box.top) -
          (box.height - target.height) / 2;
        container.scrollTop = Math.max(0, centred);
      });
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      for (const type of inputs) container.removeEventListener(type, takeOver);
    };
  }, [containerRef, occasion, ready]);
}

/** A destination row; nested rows sit in a submenu without their own icon. */
function NavigationLeaf({
  item,
  Icon,
  activeKey,
  collapsed,
  onNavigate,
  gap = false,
  nested = false,
  shortcut = false,
}: RowProps & {
  readonly item: NavigationItem;
  readonly Icon?: LucideIcon;
  readonly gap?: boolean;
  readonly nested?: boolean;
  /** A pinned row among other modules' rows, so it takes its full name. */
  readonly shortcut?: boolean;
}) {
  const t = useTranslations("Navigation");
  const active = item.key === activeKey;
  const label = t(shortcut ? item.labelKey : menuLabelKey(item));
  const count = useEntryCount(item.key);
  return (
    <SidebarMenuItem className={gap ? "mt-3" : undefined}>
      <SidebarMenuButton
        asChild
        isActive={active}
        {...(collapsed ? { tooltip: label } : {})}
        className={sidebarRowClassName(
          collapsed,
          active && "font-semibold",
          nested && "text-muted dense:min-h-8",
        )}
      >
        <SidebarNavigationLink
          href={item.href}
          className="relative"
          aria-current={active ? "page" : undefined}
          {...(onNavigate === undefined
            ? {}
            : { navigate: () => onNavigate(item.href) })}
        >
          {Icon === undefined ? null : (
            <Icon aria-hidden="true" className="size-4" />
          )}
          <span className={collapsed ? "sr-only" : "truncate"}>{label}</span>
          {count === null ? null : (
            <>
              <CountPill
                text={count}
                {...(collapsed
                  ? { className: "absolute top-1.5 left-[calc(50%+0.625rem)]" }
                  : {})}
              />{" "}
              <span className="sr-only">
                {t("waitingCount", { number: count })}
              </span>
            </>
          )}
          <NavigationPendingIndicator />
        </SidebarNavigationLink>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/**
 * A collapsible group of related destinations. It opens on arrival at one of
 * its children; on the icon rail it expands the sidebar and then itself.
 */
function NavigationSubmenu({
  entry,
  activeKey,
  collapsed,
  onNavigate,
  currentLocation = false,
  shortcuts = false,
}: RowProps & {
  readonly entry: Extract<SidebarEntry, { kind: "submenu" }>;
  readonly currentLocation?: boolean;
  readonly shortcuts?: boolean;
}) {
  const t = useTranslations("Navigation");
  const { setOpen, isMobile, openMobile } = useSidebar();
  const submenuId = useId();
  const active =
    currentLocation || entry.items.some((item) => item.key === activeKey);
  const [expanded, setExpanded] = useState(active || shortcuts);
  // A search result or browser history can enter a child without a menu click.
  // Reveal that destination on arrival, while still allowing manual collapse.
  const [previousSelection, setPreviousSelection] = useState({
    activeKey,
    currentLocation,
  });
  const [previousMobileOpen, setPreviousMobileOpen] = useState(openMobile);
  if (
    previousSelection.activeKey !== activeKey ||
    previousSelection.currentLocation !== currentLocation
  ) {
    setPreviousSelection({ activeKey, currentLocation });
    if (active) setExpanded(true);
  }
  // A rapid reopen can preserve this component through the exit animation.
  // Restore the active group once per opening, while allowing collapse within it.
  if (previousMobileOpen !== openMobile) {
    setPreviousMobileOpen(openMobile);
    if (isMobile && openMobile && active) setExpanded(true);
  }
  const open = expanded && !collapsed;
  const label = t(entry.labelKey);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        type="button"
        isActive={currentLocation || (active && !open)}
        aria-current={currentLocation ? "location" : undefined}
        aria-expanded={open}
        aria-controls={submenuId}
        {...(collapsed ? { tooltip: label } : {})}
        className={sidebarRowClassName(collapsed)}
        onClick={() => {
          if (collapsed) {
            setOpen(true);
            setExpanded(true);
          } else setExpanded((value) => !value);
        }}
      >
        <entry.Icon aria-hidden="true" className="size-4" />
        <span className={collapsed ? "sr-only" : "min-w-0 flex-1 truncate"}>
          {label}
        </span>
        {collapsed ? null : (
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "text-muted transition-transform motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
        )}
      </SidebarMenuButton>
      <SidebarMenu
        id={submenuId}
        hidden={!open}
        aria-label={label}
        // `w-auto` keeps the indented list inside its row; the menu default is full width.
        className="mt-1 mb-2 ml-5 w-auto gap-1 border-l border-sidebar-border pl-3"
      >
        {entry.items.map((item) => (
          <NavigationLeaf
            key={item.key}
            item={item}
            activeKey={activeKey}
            collapsed={false}
            onNavigate={onNavigate}
            nested
            shortcut={shortcuts}
          />
        ))}
      </SidebarMenu>
    </SidebarMenuItem>
  );
}
