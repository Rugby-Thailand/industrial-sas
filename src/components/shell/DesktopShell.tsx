"use client";

// Adapted from @reui/c-sidebar-2: branded header, icon rail, account footer,
// and inset content. Routes and account information come from the real app.
// Navigation rows, their presentation data and the drawer search handoff
// live in `@/components/shell`.
import {
  useCallback,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { useAuth } from "@clerk/nextjs";
import { Menu, PanelLeft, X } from "lucide-react";
import { useTranslations } from "next-intl";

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
import { LocaleSwitcher } from "@/components/shell/LocaleSwitcher";
import {
  GlobalSearchProvider,
  useGrantedPermissions,
} from "@/components/shell/search/GlobalSearchProvider";
import { PinUndoBar } from "@/components/shell/PinUndo";
import { QuickMenuPinningProvider } from "@/features/dashboard/useQuickMenuPinning";
import { HOME_ELIGIBILITY_PERMISSIONS } from "../../../convex/model/home/quickMenu";
import {
  HeaderSearchTrigger,
  SidebarSearchTriggers,
} from "@/components/shell/search/SearchTriggers";
import { SidebarNavigation } from "@/components/shell/SidebarNavigation";
import { useDrawerSearchHandoff } from "@/components/shell/useDrawerSearchHandoff";
import { useOrganizationName } from "@/components/shell/useOrganizationName";
import {
  HeaderWarehouse,
  WorkspaceContextBar,
} from "@/components/shell/WorkspaceContextBar";
import { useConnectionStall } from "@/components/system/connectionStall";
import { Button } from "@/components/ui/button";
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
  const menuOpener = useRef<HTMLButtonElement>(null);
  return (
    <TooltipProvider>
      <NavigationProgressProvider>
        <NavigationGuardProvider>
          <GlobalSearchProvider>
            {/* One stall answer for the notice and every loading presenter,
                including the phone drawer's portal. */}
            <ConnectionStallProvider>
              <ShellPinning>
                <SidebarProvider
                  defaultOpen={defaultOpen}
                  className="relative h-dvh min-h-0 w-full overflow-hidden bg-canvas text-text"
                  style={
                    {
                      "--sidebar-width-icon": "4rem",
                      "--sidebar-width": "18rem",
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
                  <SidebarInset className="min-w-0 overflow-hidden [@media(max-height:30rem)]:overflow-y-auto">
                    <header className="shrink-0 border-b border-border bg-surface px-3 py-2 lg:px-6">
                      <div className="flex items-center gap-1 sm:gap-2">
                        <MobileNavigationDisclosure menuOpener={menuOpener} />
                        <HeaderBrand />
                        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
                          <HeaderSearchTrigger />
                          {/* The language shortcut fits at every width; on a
                            phone the theme lives with the account in the
                            drawer's Account & preferences. */}
                          <LocaleSwitcher />
                          <div className="hidden md:contents">
                            <ThemeToggle />
                          </div>
                        </div>
                      </div>
                      <ConnectionNotice focusFallbackId={MAIN_ID} />
                    </header>
                    <main
                      id={MAIN_ID}
                      tabIndex={0}
                      className={cn(
                        "min-w-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [@media(max-height:30rem)]:flex-none [@media(max-height:30rem)]:overflow-visible",
                        usageReport
                          ? "bg-surface px-3.5 py-5 sm:px-6 sm:py-6 lg:px-9 lg:py-7"
                          : "p-3 sm:p-4 lg:px-6 lg:py-4",
                      )}
                    >
                      <NavigationContent>{children}</NavigationContent>
                    </main>
                    <PinUndoBar />
                  </SidebarInset>
                </SidebarProvider>
              </ShellPinning>
            </ConnectionStallProvider>
          </GlobalSearchProvider>
        </NavigationGuardProvider>
      </NavigationProgressProvider>
    </TooltipProvider>
  );
}

/** Direct Home pinning for members who can reach Home, owned by the shell. */
function ShellPinning({ children }: { readonly children: ReactNode }) {
  const granted = useGrantedPermissions();
  const enabled = HOME_ELIGIBILITY_PERMISSIONS.some((code) =>
    granted.includes(code),
  );
  return (
    <QuickMenuPinningProvider enabled={enabled}>
      {children}
    </QuickMenuPinningProvider>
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
    <Button
      ref={buttonRef}
      variant="ghost"
      size="icon"
      data-slot="sidebar-trigger"
      className="aria-expanded:bg-transparent"
      onClick={toggleSidebar}
      aria-label={label}
      title={label}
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
    </Button>
  );
}

/**
 * The organization this session works in, as the header's brand. Until it
 * resolves, a placeholder holds its place rather than repeating the product
 * name the sidebar already shows. The selected warehouse joins it as a
 * second line while the sidebar's selector is out of sight.
 */
function HeaderBrand() {
  const name = useOrganizationName();
  const storageContext = !isHrPath(usePathname());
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
  const storageContext = !isHrPath(usePathname());
  const drawer = useRef<SheetCompletionHandle>(null);
  const searchHandoff = useDrawerSearchHandoff(menuOpener, drawer);
  // This router outlives the drawer's links, which unmount as it closes.
  const router = useRouter();
  const pathname = usePathname();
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
  // The drawer has no Radix trigger, so its close would drop focus to the
  // page body. Unless a Search handoff owns focus, return it to the header's
  // menu button, the control that opened the drawer.
  const { onDrawerCloseAutoFocus } = searchHandoff;
  const closeDrawerFocus = useCallback(
    (event: Event) => {
      if (onDrawerCloseAutoFocus(event)) return;
      const opener = menuOpener.current;
      if (!opener?.isConnected) return;
      event.preventDefault();
      opener.focus();
    },
    [onDrawerCloseAutoFocus, menuOpener],
  );
  // A language switch from the drawer: consume the drawer entry first, then
  // replace the restored origin (with its own query and hash) in the other
  // language. LocaleSwitcher applies the unsaved-work guard itself.
  const switchFromDrawer = useCallback(
    (go: () => void) => {
      drawer.current?.complete(() => {
        if (!mounted.current) return;
        setOpenMobile(false);
        go();
      });
    },
    [setOpenMobile],
  );
  return (
    <Sidebar
      collapsible="icon"
      {...(!isMobile
        ? { role: "complementary", "aria-label": t("primary") }
        : {
            onMobileCloseAutoFocus: closeDrawerFocus,
            mobileCompletionRef: drawer,
          })}
      className="absolute h-full border-border"
      mobileTitle={t("primary")}
      mobileCloseLabel={t("closeMenu")}
    >
      <SidebarHeader className={cn("gap-3 px-4 pt-3 pb-2", collapsed && "p-2")}>
        {/* The product name on its own row, beside the toggle; the header
            names the organization, and the warehouse has its own label. */}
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
          <NavigationDisclosure />
        </div>
        {storageContext ? (
          <WorkspaceContextBar
            collapsed={collapsed}
            {...(isMobile ? { onNavigate: navigateFromDrawer } : {})}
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
              preferences: (
                <>
                  <LocaleSwitcher handoff={switchFromDrawer} />
                  <ThemeToggle />
                </>
              ),
            }
          : {})}
      />
    </Sidebar>
  );
}
