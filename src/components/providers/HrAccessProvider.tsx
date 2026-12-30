"use client";

import { useConvexAuth } from "convex/react";
import { createContext, useContext, useMemo, type ReactNode } from "react";

import { failureCodeOf } from "@/lib/convex/ledgerState";

import { useShellSection } from "./shellBootstrap";
import { useBusinessDate } from "./useBusinessDate";

export interface HrSite {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

export interface HrAccessValue {
  /** LOADING until settled; NONE when the member holds no HR permission. */
  readonly status: "UNAVAILABLE" | "LOADING" | "READY" | "NONE";
  readonly permissions: readonly string[];
  readonly organizationName?: string;
  readonly timezone?: string;
  readonly timezoneSupported: boolean;
  /**
   * The organization's business date for display, derived on this device
   * from the organization's offset and refreshed at local midnight. Never
   * authoritative: server writes and locks use the server clock.
   */
  readonly today?: string;
  readonly employee?: {
    readonly id: string;
    readonly code: string;
    readonly displayName: string;
  };
  /** Which payslip pages have something for the member. */
  readonly payslips?: { readonly own: boolean; readonly files: boolean };
  readonly sites: readonly HrSite[];
  /** False when the member's site scope exceeds the pilot listing bound. */
  readonly sitesComplete?: boolean;
  /** Organization, actor and linked employee isolate cached write intents. */
  readonly identityKey?: string;
}

const UNAVAILABLE: HrAccessValue = Object.freeze({
  status: "UNAVAILABLE",
  permissions: [],
  timezoneSupported: true,
  sites: [],
});

const HrAccessContext = createContext<HrAccessValue>(UNAVAILABLE);

/**
 * HR display access, queried separately from the storage workspace so a
 * member with HR access only is not stranded behind storage permissions.
 * Display only: each HR function authorizes on the server. The query is
 * clock-free (cacheable all day); `today` is derived here.
 */
export function HrAccessProvider({
  children,
  allowPartialAccess = false,
}: {
  readonly children: ReactNode;
  readonly allowPartialAccess?: boolean;
}) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const queryState = useShellSection(
    "hrAccess",
    !isLoading && isAuthenticated ? {} : "skip",
  );
  const outcome = queryState.status === "success" ? queryState.data : undefined;
  const queryError =
    queryState.status === "error" ? queryState.error : undefined;
  const today = useBusinessDate(
    outcome?.ok === true && outcome.value.timezoneSupported
      ? outcome.value.offsetMinutes
      : undefined,
  );
  const value = useMemo<HrAccessValue>(() => {
    if (isLoading) return { ...UNAVAILABLE, status: "LOADING" };
    if (!isAuthenticated) return UNAVAILABLE;
    if (queryError !== undefined) {
      if (failureCodeOf(queryError) === "ACTIVE_ORGANIZATION_MISSING")
        return { ...UNAVAILABLE, status: "NONE" };
      if (allowPartialAccess) return UNAVAILABLE;
      throw queryError;
    }
    if (outcome === undefined) return { ...UNAVAILABLE, status: "LOADING" };
    if (!outcome.ok) return { ...UNAVAILABLE, status: "NONE" };
    const access = outcome.value;
    return {
      status: "READY",
      permissions: access.permissions,
      organizationName: access.organizationName,
      timezone: access.timezone,
      timezoneSupported: access.timezoneSupported,
      ...(today === undefined ? {} : { today }),
      ...(access.employee === undefined ? {} : { employee: access.employee }),
      ...(access.payslips === undefined ? {} : { payslips: access.payslips }),
      sites: access.sites,
      sitesComplete: access.sitesComplete,
      identityKey: `${access.organizationId}:${access.actorUserId}:${access.employee?.id ?? "not-linked"}`,
    };
  }, [
    allowPartialAccess,
    isAuthenticated,
    isLoading,
    queryError,
    outcome,
    today,
  ]);
  return (
    <HrAccessContext.Provider value={value}>
      {children}
    </HrAccessContext.Provider>
  );
}

export function useHrAccess(): HrAccessValue {
  return useContext(HrAccessContext);
}

/** Whether the member holds `code`, or any one of a list of codes. */
export function useHrCan(code: string | readonly string[]): boolean {
  const access = useHrAccess();
  return (
    access.status === "READY" &&
    [code].flat().some((one) => access.permissions.includes(one))
  );
}
