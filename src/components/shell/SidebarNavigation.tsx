import { Spinner } from "@/components/ui/spinner";
import {
  ChevronDown,
  ChevronRight,
  CloudOff,
  House,
  Pin,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type RefObject } from "react";

import { NavigationPendingIndicator } from "@/components/shell/NavigationPendingIndicator";
import { HOME_ELIGIBILITY_PERMISSIONS } from "../../../convex/model/home/quickMenu";
import { useGrantedPermissions } from "@/components/shell/search/GlobalSearchProvider";
import { SidebarNavigationLink } from "@/components/shell/SidebarNavigationLink";
import {
  groupSidebarItems,
  sidebarActiveHref,
  navigationLabelKey,
  type SidebarEntry,
} from "@/components/shell/sidebarEntries";
import { sidebarRowClassName } from "@/components/shell/sidebarRow";
import { useContentBelow } from "@/components/shell/useContentBelow";
import { useVisibleNavigation } from "@/components/shell/useVisibleNavigation";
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
import {
  activeNavigationHref,
  ROUTES,
  staticDestination,
  type NavigationItem,
} from "@/lib/navigation";
import { cn } from "@/lib/utils";
import {
  quickMenuKeyForHref,
  useQuickMenuPins,
  useUndoHost,
  type QuickMenuPinning,
} from "@/features/dashboard/useQuickMenuPinning";
import { PinUndo } from "@/components/shell/PinUndo";

/** Every destination row and submenu toggle, nested rows included. */
const MENU_ROW_SELECTOR = "[data-sidebar=menu-item]";

interface RowProps {
  readonly activeHref: string | undefined;
  readonly collapsed: boolean;
  /** The mobile drawer's handoff for a chosen destination (see the link). */
  readonly onNavigate: ((href: string) => void) | undefined;
  /** Direct Home pinning for permitted shortcut destinations. */
  readonly pins: QuickMenuPinning | undefined;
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
  const labelPrefix = useId();
  const { sections, settled } = useVisibleNavigation();
  const granted = useGrantedPermissions();
  const showHome = HOME_ELIGIBILITY_PERMISSIONS.some((code) =>
    granted.includes(code),
  );
  const navigationLoading = !settled && sections.length === 0;
  // A stalled connection is announced by the shell's notice; the menu's
  // placeholder then says when it fills, quietly and without motion.
  const waiting = useConnectionStall() !== null;
  const activeHref = sidebarActiveHref(
    activeNavigationHref(pathname, [
      ...(showHome ? [ROUTES.dashboard] : []),
      ...sections.flatMap((section) => section.items.map((item) => item.href)),
    ]),
    sections.flatMap((section) => section.items),
  );
  const pinning = useQuickMenuPins();
  const pins = collapsed || pinning === null ? undefined : pinning;
  const row: RowProps = { activeHref, collapsed, onNavigate, pins };
  const { isMobile, openMobile } = useSidebar();
  const contentRef = useRef<HTMLDivElement>(null);
  // Reveal on each opening, including reopening during the closing animation,
  // once grants settle so the active row and its open submenu are final.
  useRevealActiveRow(
    contentRef,
    isMobile && openMobile,
    settled && activeHref !== undefined,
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
        className={cn("gap-3 px-4 pt-3 pb-2", collapsed && "px-2 pb-4")}
      >
        {showHome && (
          <SidebarMenu aria-label={t("home")}>
            <NavigationLeaf
              item={{
                href: ROUTES.dashboard,
                labelKey: "home",
                permissionCodes: [],
              }}
              Icon={House}
              {...row}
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
          return (
            <SidebarGroup
              data-module-menu=""
              key={section.labelKey}
              className="p-0 [&+&]:pt-1"
            >
              <SidebarGroupLabel
                id={labelId}
                className={
                  collapsed
                    ? "sr-only"
                    : "mb-1 px-3 text-xs font-medium text-muted"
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
                        {...row}
                      />
                    ) : (
                      <NavigationLeaf
                        key={entry.item.href}
                        item={entry.item}
                        Icon={entry.Icon}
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
 * Scrolls the current page's row into the drawer's visible area once per
 * opening, after `ready`. It sets only the drawer's own `scrollTop`, so the page
 * behind never scrolls and focus never moves. A row already in view is left
 * where it is, and any wheel, touch, pointer or key input in the drawer
 * before the reveal hands control to the user.
 */
function useRevealActiveRow(
  containerRef: RefObject<HTMLElement | null>,
  open: boolean,
  ready: boolean,
) {
  const done = useRef(false);
  useEffect(() => {
    if (!open) {
      done.current = false;
      return;
    }
    const container = containerRef.current;
    if (!container || done.current) return;
    const takeOver = () => {
      done.current = true;
    };
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const type of inputs)
      container.addEventListener(type, takeOver, { passive: true });
    let frame: number | undefined;
    if (ready)
      frame = requestAnimationFrame(() => {
        if (done.current) return;
        done.current = true;
        const row = container.querySelector<HTMLElement>(
          '[aria-current="page"]',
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
  }, [containerRef, open, ready]);
}

/** A destination row; nested rows sit in a submenu without their own icon. */
function NavigationLeaf({
  item,
  Icon,
  activeHref,
  collapsed,
  onNavigate,
  pins,
  nested = false,
}: RowProps & {
  readonly item: NavigationItem;
  readonly Icon?: LucideIcon;
  readonly nested?: boolean;
}) {
  const t = useTranslations("Navigation");
  const active = item.href === activeHref;
  const label = t(navigationLabelKey(item, nested));
  const pinKey = pins ? quickMenuKeyForHref(item.href) : undefined;
  const pinState = pinKey ? pins?.state(pinKey) : undefined;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={active}
        {...(collapsed ? { tooltip: label } : {})}
        className={sidebarRowClassName(
          collapsed,
          active && "font-semibold",
          nested && "text-muted dense:min-h-9",
          pinState && "pe-12 pointer-fine:pe-10",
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
          <NavigationPendingIndicator />
        </SidebarNavigationLink>
      </SidebarMenuButton>
      {pins && pinKey && pinState ? (
        <button
          type="button"
          data-sidebar="menu-action"
          data-home-pin={pinKey}
          aria-label={t("pinToHome", { label })}
          aria-pressed={pinState === "pinned"}
          // Not `disabled`: that would drop keyboard focus mid-save. The
          // toggle ignores presses while any pin is being saved.
          aria-disabled={pins.pending !== null ? true : undefined}
          onClick={() => pins.toggle(pinKey)}
          className={cn(
            "absolute end-1 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-md text-muted focus-ring transition-opacity hover:bg-sidebar-accent hover:text-text disabled:cursor-default motion-reduce:transition-none pointer-fine:size-8",
            pinState === "pinned"
              ? "text-link"
              : // Unpinned rows stay quiet until the row is pointed at or focused.
                "pointer-fine:opacity-0 pointer-fine:group-focus-within/menu-item:opacity-100 pointer-fine:group-hover/menu-item:opacity-100",
          )}
        >
          {pins.pending === pinKey ? (
            <Spinner aria-hidden="true" className="size-4" />
          ) : (
            <Pin
              aria-hidden="true"
              className={cn("size-4", pinState === "pinned" && "fill-current")}
            />
          )}
        </button>
      ) : null}
    </SidebarMenuItem>
  );
}

/**
 * The outcome of a direct pin: the committed change with its timed Undo, or
 * a failure or an unresolved earlier save with its next step.
 */
export function SidebarPinFeedback({
  collapsed,
  onNavigate,
}: {
  readonly collapsed: boolean;
  readonly onNavigate?: RowProps["onNavigate"];
}) {
  const t = useTranslations("Navigation");
  const pinning = useQuickMenuPins();
  const pins = collapsed ? null : pinning;
  // Keep the countdown action visible even when the destination list scrolls.
  useUndoHost(pins);
  if (!pins) return null;
  const { notice, pending } = pins;
  const label = (key: Parameters<QuickMenuPinning["toggle"]>[0]) =>
    t(staticDestination(key).labelKey);
  // A committed change is announced by its Undo status below.
  const spoken =
    pending && pins.undo?.phase !== "pending" ? t("pinningToHome") : "";
  const visible =
    notice?.kind === "failed"
      ? t("pinFailed", { label: label(notice.key) })
      : notice?.kind === "changed"
        ? t("pinChanged", { label: label(notice.key) })
        : notice?.kind === "recovery"
          ? t("pinRecovery")
          : "";
  return (
    <>
      <p aria-live="polite" className="sr-only">
        {spoken}
      </p>
      {visible && !pending ? (
        <p
          role="status"
          data-testid="sidebar-pin-notice"
          className="-mt-1 px-3 text-xs leading-5 text-muted"
        >
          {visible}{" "}
          {notice?.kind === "recovery" ? (
            // The drawer's own handoff: it consumes the drawer entry first and
            // honours the unsaved-work guard, like every destination row.
            <SidebarNavigationLink
              href={ROUTES.dashboard}
              className="font-medium text-link underline-offset-2 focus-ring hover:underline"
              {...(onNavigate === undefined
                ? {}
                : { navigate: () => onNavigate(ROUTES.dashboard) })}
            >
              {t("pinRecoveryAction")}
            </SidebarNavigationLink>
          ) : null}
        </p>
      ) : null}
      <PinUndo pins={pins} variant="inline" />
    </>
  );
}

/**
 * A collapsible group of related destinations. It opens on arrival at one of
 * its children; on the icon rail it expands the sidebar and then itself.
 */
function NavigationSubmenu({
  entry,
  activeHref,
  collapsed,
  onNavigate,
  pins,
}: RowProps & {
  readonly entry: Extract<SidebarEntry, { kind: "submenu" }>;
}) {
  const t = useTranslations("Navigation");
  const { setOpen, isMobile, openMobile } = useSidebar();
  const submenuId = useId();
  const active = entry.items.some((item) => item.href === activeHref);
  const [expanded, setExpanded] = useState(active);
  // A search result or browser history can enter a child without a menu click.
  // Reveal that destination on arrival, while still allowing manual collapse.
  const [previousHref, setPreviousHref] = useState(activeHref);
  const [previousMobileOpen, setPreviousMobileOpen] = useState(openMobile);
  if (previousHref !== activeHref) {
    setPreviousHref(activeHref);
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
        isActive={active && !open}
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
            key={item.href}
            item={item}
            activeHref={activeHref}
            collapsed={false}
            onNavigate={onNavigate}
            pins={pins}
            nested
          />
        ))}
      </SidebarMenu>
    </SidebarMenuItem>
  );
}
