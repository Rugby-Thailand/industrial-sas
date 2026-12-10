"use client";

import { useAuth } from "@clerk/nextjs";
import { useTranslations } from "next-intl";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useAiUsageAccess } from "@/components/providers/AiUsageAccessProvider";
import { useCustomerNavigationAccess } from "@/components/providers/CustomerNavigationAccessProvider";
import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { isCellSwitchedOff } from "@/lib/authorization/effectiveGrants";
import { CELL_BY_CODE } from "../../../../convex/model/authorization/featureRegistry";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { useRouter } from "@/i18n/navigation";
import {
  destinationHref,
  canOpenTarget,
  type DestinationTarget,
} from "@/lib/navigation";
import {
  MODULE_ENTRY_PERMISSION,
  menuGrantedCodes,
} from "../../../../convex/model/home/quickMenu";
import { guardedNavigate } from "@/lib/navigationGuard";
import type { PageSearchContext } from "@/lib/search/resolveIntent";

import { PageContextSetter } from "./pageContext";
import { recentStorageKey, rememberRecent } from "./recent";
import { searchesPeople } from "./searchScope";
import { preloadSearchResults, SearchDialog } from "./SearchDialog";

export type SearchMode = "SEARCH" | "AI";

interface SearchControls {
  readonly open: (mode: SearchMode) => void;
  /** AI Search is an HR capability; storage-only members never see it. */
  readonly aiAvailable: boolean;
  /** Search finds employees too; the triggers and placeholder say so. */
  readonly canSearchPeople: boolean;
}

const SearchControlsContext = createContext<SearchControls | null>(null);

/** The grants used by the sidebar and global search. */
export function useGrantedPermissions(): readonly string[] {
  const workspace = useWorkspace();
  const hr = useHrAccess();
  const usage = useAiUsageAccess();
  const { permissions: customerGrants } = useCustomerNavigationAccess();
  const effective = useEffectiveGrants();
  const storage = workspace.permissionsReady
    ? workspace.navigationPermissions
    : null;
  const hrGrants = hr.status === "READY" ? hr.permissions : null;
  const usageGrants = usage.status === "READY" ? usage.permissions : null;
  const effectiveGrants = effective?.ready ? effective.grantedCodes : null;
  const switchedOffKeys = effective?.ready ? effective.switchedOffKeys : null;
  // Until the organization's mode is known, split Reads follow legacy (E7.4).
  const permissionMode = effective?.ready ? effective.permissionMode : "legacy";
  return useMemo(() => {
    const combined = [
      ...new Set([
        ...(storage === null
          ? []
          : [MODULE_ENTRY_PERMISSION.planner, ...storage]),
        ...customerGrants,
        ...(hrGrants ?? []),
        ...(usageGrants ?? []),
        ...(effectiveGrants ?? []),
      ]),
    ];
    const switchedOn =
      !switchedOffKeys || switchedOffKeys.length === 0
        ? combined
        : combined.filter((code) => {
            const cell = CELL_BY_CODE.get(code);
            return (
              cell === undefined ||
              !isCellSwitchedOff(switchedOffKeys, cell.featureKey, cell)
            );
          });
    return menuGrantedCodes(switchedOn, permissionMode, switchedOffKeys ?? []);
  }, [
    storage,
    customerGrants,
    hrGrants,
    usageGrants,
    effectiveGrants,
    switchedOffKeys,
    permissionMode,
  ]);
}

/**
 * Global search for the shell: the dialog, the ⌘K / Ctrl+K shortcut, the
 * selected-record context pages publish, and guarded navigation to typed
 * destinations. Nothing is queried until the dialog is open and text typed.
 */
export function GlobalSearchProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const t = useTranslations("Search");
  const router = useRouter();
  // Lives with the provider, so a choice survives the dialog body unmounting.
  const completion = useRef<DialogCompletionHandle>(null);
  const hr = useHrAccess();
  const { userId, orgId } = useAuth();
  const recentKey = recentStorageKey(userId, orgId);
  const workspace = useWorkspace();
  const granted = useGrantedPermissions();
  const mounted = useRef(true);
  const navigationContext = {
    granted,
    userId,
    orgId,
    identityKey: hr.identityKey ?? null,
    workspaceOrgId: workspace.organization?.id ?? null,
  };
  const latest = useRef(navigationContext);
  useLayoutEffect(() => {
    latest.current = navigationContext;
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [state, setState] = useState<{ open: boolean; mode: SearchMode }>({
    open: false,
    mode: "SEARCH",
  });
  const openRef = useRef(state.open);
  useLayoutEffect(() => {
    openRef.current = state.open;
  });
  const [pageContext, setPageContext] = useState<PageSearchContext | null>(
    null,
  );
  const [announcement, setAnnouncement] = useState("");
  const aiAvailable =
    hr.status === "READY" && hr.permissions.includes("hr.self.access");

  const open = useCallback((mode: SearchMode) => {
    preloadSearchResults();
    setState({ open: true, mode });
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() === "k" &&
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.isComposing
      ) {
        event.preventDefault();
        if (!openRef.current) preloadSearchResults();
        setState((current) =>
          current.open ? current : { open: true, mode: "SEARCH" },
        );
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const navigate = useCallback(
    (target: DestinationTarget, trail: string) => {
      const href = destinationHref(target);
      // Only app-built, permitted destinations are ever pushed.
      if (href === null || !canOpenTarget(target, granted)) return false;
      const originPathname = window.location.pathname;
      const origin = latest.current;
      const isValid = () =>
        mounted.current &&
        window.location.pathname === originPathname &&
        latest.current.userId === origin.userId &&
        latest.current.orgId === origin.orgId &&
        latest.current.identityKey === origin.identityKey &&
        latest.current.workspaceOrgId === origin.workspaceOrgId &&
        canOpenTarget(target, latest.current.granted);
      // The dialog consumes its own entry (retaining the underlay's draft)
      // before the guarded push asks about leaving. Closing and pushing
      // together would traverse while the push is pending, and Next's restore
      // of the origin would cancel it. Results render only inside the
      // dialog, so its handle is mounted.
      completion.current?.complete(() => {
        if (!isValid()) return;
        // Normally already closed by its own Back; never left open otherwise.
        setState((current) =>
          current.open ? { ...current, open: false } : current,
        );
        guardedNavigate(
          () => {
            if (!isValid()) return;
            // Only a destination actually opened is offered as recent.
            rememberRecent(recentKey, target);
            setAnnouncement(t("navigating", { trail }));
            router.push(href);
          },
          { isValid },
        );
      });
      return true;
    },
    [granted, recentKey, router, t],
  );

  const canSearchPeople = searchesPeople(granted);
  const controls = useMemo(
    () => ({ open, aiAvailable, canSearchPeople }),
    [aiAvailable, canSearchPeople, open],
  );
  return (
    <SearchControlsContext.Provider value={controls}>
      <PageContextSetter.Provider value={setPageContext}>
        {children}
        <SearchDialog
          completionRef={completion}
          open={state.open}
          mode={state.mode}
          aiAvailable={aiAvailable}
          granted={granted}
          pageContext={pageContext}
          onOpenChange={(next) =>
            setState((current) => ({ ...current, open: next }))
          }
          onModeChange={(mode) => setState((current) => ({ ...current, mode }))}
          onNavigate={navigate}
        />
        <p className="sr-only" role="status" aria-live="polite">
          {announcement}
        </p>
      </PageContextSetter.Provider>
    </SearchControlsContext.Provider>
  );
}

export function useSearchControls(): SearchControls | null {
  return useContext(SearchControlsContext);
}
