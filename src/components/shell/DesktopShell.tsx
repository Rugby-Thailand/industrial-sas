"use client";

// Adapted from @reui/c-sidebar-2: branded header, icon rail, account footer,
// and inset content. Routes and account information come from the real app.
// Navigation rows, their presentation data and the drawer search handoff
// live in `@/components/shell`.
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { useAuth } from "@clerk/nextjs";
import { Menu, PanelLeft, X } from "lucide-react";
import { useTranslations } from "next-intl";

import { ApprovalsCount } from "@/components/shell/ApprovalsCount";
import { WorkspaceAccessBoundary } from "@/components/providers/WorkspaceAccessBoundary";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import {
  NavigationContent,
  NavigationProgressProvider,
} from "@/components/system/NavigationProgress";
import { SkipToContentLink } from "@/components/shell/SkipToContentLink";
import { SidebarAccount } from "@/components/shell/AccountButton";
import {
  ConnectionNotice,
  ConnectionStallProvider,
} from "@/components/shell/ConnectionNotice";
import { PRIMARY_NAV_ID } from "./useOpenAllMenus";
import { HrLandingRedirect } from "@/components/shell/HrLandingRedirect";
import {
  LocaleButton,
  LocaleSwitcher,
  useLocaleSwitch,
} from "@/components/shell/LocaleSwitcher";
import { ModulePhoneBar } from "@/components/shell/ModulePhoneBar";
import { NotificationBell } from "@/components/shell/NotificationBell";
import { GlobalSearchProvider } from "@/components/shell/search/GlobalSearchProvider";
import {
  HeaderSearchTrigger,
  SidebarSearchTriggers,
} from "@/components/shell/search/SearchTriggers";
import { SidebarNavigation } from "@/components/shell/SidebarNavigation";
import { useSignOutNotice } from "@/components/shell/signOut";
import { useKeptNotice } from "@/components/shell/useKeptNotice";
import { useDrawerSearchHandoff } from "@/components/shell/useDrawerSearchHandoff";
import { useOrganizationName } from "@/components/shell/useOrganizationName";
import {
  HeaderWarehouse,
  WorkspaceContextBar,
} from "@/components/shell/WorkspaceContextBar";
import { useConnectionStall } from "@/components/system/connectionStall";
import { ScanOwnerContext } from "@/components/system/keptScans";
import type { SheetCompletionHandle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import {
  Sidebar,
  SidebarHeader,
  SidebarInset,
  SidebarProvider,
  useSidebar,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { IconButton } from "@/components/ui/IconButton";
import { usePathname, useRouter } from "@/i18n/navigation";
import { ROUTES, isHrPath } from "@/lib/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";
import { cn } from "@/lib/utils";

const MAIN_ID = "main-content";

export function DesktopShell({
  children,
  defaultOpen = true,
}: {
  readonly children: ReactNode;
  /**
   * Whether the desktop sidebar starts expanded: the member's last choice,
   * read from the sidebar's cookie by the server layout, so the icon rail
   * survives a reload or a language switch. Phones always start closed.
   */
  readonly defaultOpen?: boolean;
}) {
  const t = useTranslations("Navigation");
  const pathname = usePathname();
  const usageReport = pathname === ROUTES.aiUsage;
  const home = pathname === ROUTES.dashboard;
  // These take what is left of the window and scroll inside themselves.
  const fills =
    pathname === ROUTES.storageMap || pathname === ROUTES.customerLine;
  const menuOpener = useRef<HTMLButtonElement>(null);
  return (
    <TooltipProvider>
      <NavigationProgressProvider>
        <NavigationGuardProvider>
          <WorkspaceAccessBoundary>
            <GlobalSearchProvider>
              <ApprovalsCount>
                {/* One stall answer for the notice and every loading presenter,
                including the phone drawer's portal. */}
                <ConnectionStallProvider>
                  <ScanOwnerProvider>
                    <SidebarProvider
                      defaultOpen={defaultOpen}
                      className="relative h-dvh min-h-0 w-full overflow-hidden bg-canvas text-text"
                      style={
                        {
                          "--sidebar-width-icon": "4rem",
                          "--sidebar-width": "15rem",
                        } as CSSProperties
                      }
                    >
                      <SkipToContentLink targetId={MAIN_ID}>
                        {t("skipToContent")}
                      </SkipToContentLink>
                      <HrLandingRedirect />
                      <AppSidebar menuOpener={menuOpener} />
                      {/* On a short viewport (a phone in landscape, large text)
                    the header and page share one scroll flow, so wrapped
                    notices and navigation cannot take all the height. */}
                      <SidebarInset className="group/inset min-w-0 overflow-hidden [@media(max-height:30rem)]:overflow-y-auto">
                        {/* On a phone an open chat (`data-covers-page`) takes
                            the whole screen; only a notice stays over it. */}
                        <header
                          className={cn(
                            "shrink-0 border-b border-border bg-surface px-3 py-2 lg:px-6",
                            "max-md:group-has-data-covers-page/inset:border-0 max-md:group-has-data-covers-page/inset:py-0",
                          )}
                        >
                          <div className="flex items-center gap-1 max-md:group-has-data-covers-page/inset:hidden sm:gap-2">
                            <MobileNavigationDisclosure
                              menuOpener={menuOpener}
                            />
                            <HeaderBrand />
                            <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
                              <HeaderSearchTrigger />
                              <NotificationBell />
                              {/* A phone keeps these two in its menu. */}
                              <div className="hidden items-center gap-2 sm:flex">
                                <LocaleSwitcher />
                                <ThemeToggle />
                              </div>
                            </div>
                          </div>
                          <HeaderNotice />
                        </header>
                        <main
                          id={MAIN_ID}
                          tabIndex={0}
                          className={cn(
                            "min-w-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [@media(max-height:30rem)]:flex-none [@media(max-height:30rem)]:overflow-visible",
                            fills
                              ? "flex flex-col overflow-hidden p-1.5 *:min-h-0 *:flex-1 sm:p-2 lg:p-3 [@media(max-height:30rem)]:h-dvh"
                              : usageReport
                                ? "bg-surface px-3.5 py-5 sm:px-6 sm:py-6 lg:px-9 lg:py-7"
                                : "p-3 sm:p-4 lg:px-6 lg:py-4",
                            home && "bg-surface",
                            "max-md:group-has-data-covers-page/inset:p-0",
                          )}
                        >
                          <NavigationContent>{children}</NavigationContent>
                        </main>
                        <ModulePhoneBar />
                      </SidebarInset>
                    </SidebarProvider>
                  </ScanOwnerProvider>
                </ConnectionStallProvider>
              </ApprovalsCount>
            </GlobalSearchProvider>
          </WorkspaceAccessBoundary>
        </NavigationGuardProvider>
      </NavigationProgressProvider>
    </TooltipProvider>
  );
}

/** Scans that this phone keeps belong to one person in one organization. */
function ScanOwnerProvider({ children }: { readonly children: ReactNode }) {
  const { userId } = useAuth();
  const organizationId = useWorkspace().organization?.id;
  const owner = useMemo(
    () => (userId && organizationId ? { userId, organizationId } : null),
    [userId, organizationId],
  );
  return <ScanOwnerContext value={owner}>{children}</ScanOwnerContext>;
}

/**
 * The strip below the header: the connection, the scans it holds up, and a
 * sign-out that did not work.
 */
function HeaderNotice() {
  const kept = useKeptNotice();
  const failed = useSignOutNotice(MAIN_ID);
  return (
    <ConnectionNotice focusFallbackId={MAIN_ID} instead={failed ?? kept} />
  );
}

/** Desktop disclosure stays inside the sidebar, including the icon rail. */
function MobileNavigationDisclosure({
  menuOpener,
}: {
  readonly menuOpener: RefObject<HTMLButtonElement | null>;
}) {
  const { isMobile } = useSidebar();
  return isMobile ? <NavigationDisclosure buttonRef={menuOpener} /> : null;
}

function NavigationDisclosure({
  buttonRef,
}: {
  readonly buttonRef?: RefObject<HTMLButtonElement | null>;
}) {
  const t = useTranslations("Navigation");
  const { isMobile, openMobile, open, toggleSidebar } = useSidebar();
  const expanded = isMobile ? openMobile : open;
  const label = t(
    isMobile
      ? expanded
        ? "closeMenu"
        : "openMenu"
      : expanded
        ? "collapseSidebar"
        : "expandSidebar",
  );
  return (
    <IconButton
      ref={buttonRef}
      variant="ghost"
      data-slot="sidebar-trigger"
      className="aria-expanded:bg-transparent"
      onClick={toggleSidebar}
      label={label}
      aria-expanded={expanded}
      {...(!isMobile || openMobile ? { "aria-controls": PRIMARY_NAV_ID } : {})}
    >
      {/* A phone opens a drawer menu; the desktop toggle collapses a panel. */}
      {isMobile ? (
        openMobile ? (
          <X aria-hidden="true" data-testid="menu-close-icon" />
        ) : (
          <Menu aria-hidden="true" data-testid="menu-open-icon" />
        )
      ) : (
        <PanelLeft aria-hidden="true" data-testid="sidebar-toggle-icon" />
      )}
    </IconButton>
  );
}

/**
 * The organization this session works in, as the header's brand. Until it
 * resolves, a placeholder holds its place rather than repeating the product
 * name the sidebar already shows. The selected warehouse joins it as a
 * second line on warehouse screens. Home keeps that context in the menu.
 */
function HeaderBrand() {
  const name = useOrganizationName();
  const pathname = usePathname();
  const storageContext = pathname !== ROUTES.dashboard && !isHrPath(pathname);
  const waiting = useConnectionStall() !== null;
  const t = useTranslations("App");
  return (
    <div className="min-w-0 flex-1 px-1" data-testid="header-brand">
      {name === undefined && !waiting ? (
        <Skeleton
          aria-hidden="true"
          className="h-5 w-40 max-w-full"
          data-testid="header-brand-loading"
        />
      ) : (
        <p
          className="truncate text-sm font-semibold text-text sm:text-base"
          title={name}
        >
          {name ?? (
            <>
              <span
                aria-hidden="true"
                className="hidden font-normal text-muted sm:inline"
              >
                {t("organizationLabel")} —
              </span>
              <span className="sr-only">{t("namePending")}</span>
            </>
          )}
        </p>
      )}
      {storageContext ? <HeaderWarehouse /> : null}
    </div>
  );
}

function AppSidebar({
  menuOpener,
}: {
  readonly menuOpener: RefObject<HTMLButtonElement | null>;
}) {
  const t = useTranslations("Navigation");
  const app = useTranslations("App");
  const { state, isMobile, setOpenMobile } = useSidebar();
  const collapsed = !isMobile && state === "collapsed";
  // The storage warehouse selection does not scope HR: each HR page picks
  // its own workplace. Keep the sidebar from implying otherwise there.
  const pathname = usePathname();
  const storageContext = !isHrPath(pathname);
  const home = pathname === ROUTES.dashboard;
  const drawer = useRef<SheetCompletionHandle>(null);
  const searchHandoff = useDrawerSearchHandoff(menuOpener, drawer);
  const localeSwitch = useLocaleSwitch();
  // This router outlives the drawer's links, which unmount as it closes.
  const router = useRouter();
  const workspace = useWorkspace();
  const hr = useHrAccess();
  const mounted = useRef(true);
  const { userId, orgId } = useAuth();
  const navigationContext = {
    isMobile,
    pathname,
    userId,
    orgId,
    workspaceOrgId: workspace.organization?.id ?? null,
    identityKey: hr.identityKey ?? null,
  };
  const context = useRef(navigationContext);
  useLayoutEffect(() => {
    context.current = navigationContext;
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The drawer consumes its own entry first; only then does the route push,
  // so the drawer's native Back cannot restore the origin over it.
  const navigateFromDrawer = useCallback(
    (href: string) => {
      const origin = context.current;
      const originPath = window.location.pathname;
      const isValid = () =>
        mounted.current &&
        context.current.isMobile &&
        context.current.pathname === origin.pathname &&
        window.location.pathname === originPath &&
        context.current.userId === origin.userId &&
        context.current.orgId === origin.orgId &&
        context.current.workspaceOrgId === origin.workspaceOrgId &&
        context.current.identityKey === origin.identityKey;
      // Drawer links render only inside the drawer, so its handle is mounted.
      drawer.current?.complete(() => {
        if (!isValid()) return;
        // Normally already closed by its own Back; never left open otherwise.
        setOpenMobile(false);
        guardedNavigate(
          () => {
            if (!isValid()) return;
            router.push(href);
          },
          { isValid },
        );
      });
    },
    [router, setOpenMobile],
  );
  return (
    <Sidebar
      collapsible="icon"
      {...(!isMobile
        ? { role: "complementary", "aria-label": t("primary") }
        : {
            onMobileCloseAutoFocus: searchHandoff.onDrawerCloseAutoFocus,
            mobileCompletionRef: drawer,
          })}
      className={cn(
        "absolute h-full border-border",
        home && "[&_[data-slot=sidebar-inner]]:bg-surface",
      )}
      mobileClassName={cn("max-w-80", home && "bg-surface")}
      mobileTitle={t("primary")}
      mobileCloseLabel={t("closeMenu")}
    >
      <SidebarHeader
        className={cn("gap-2 px-3 pt-2.5 pb-1.5", collapsed && "p-2")}
      >
        {/* The product name on its own row, beside the toggle and, on a
            phone, the language and the theme; the header names the
            organization, and the warehouse has its own label. */}
        <div
          className={cn(
            "flex items-center gap-1",
            collapsed && "justify-center",
          )}
        >
          <p
            className={cn(
              "min-w-0 flex-1 truncate text-base font-semibold",
              collapsed && "sr-only",
            )}
            data-testid="sidebar-brand"
          >
            {app("name")}
          </p>
          {isMobile ? (
            <div
              className="flex items-center gap-1 sm:hidden"
              data-testid="drawer-preferences"
            >
              <LocaleButton
                {...localeSwitch}
                choose={() =>
                  searchHandoff.afterDrawerClose(localeSwitch.choose)
                }
              />
              <ThemeToggle />
            </div>
          ) : null}
          <NavigationDisclosure />
        </div>
        {storageContext ? (
          <WorkspaceContextBar
            collapsed={collapsed}
            switchOnlyWithChoice={home}
          />
        ) : null}
        <SidebarSearchTriggers
          collapsed={collapsed}
          {...(isMobile ? { onOpen: searchHandoff.request } : {})}
        />
      </SidebarHeader>
      <SidebarNavigation
        id={PRIMARY_NAV_ID}
        collapsed={collapsed}
        {...(isMobile ? { onNavigate: navigateFromDrawer } : {})}
      />
      <SidebarAccount
        collapsed={collapsed}
        {...(isMobile
          ? {
              onNavigate: navigateFromDrawer,
              afterDrawerClose: searchHandoff.afterDrawerClose,
            }
          : {})}
      />
    </Sidebar>
  );
}
