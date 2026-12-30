"use client";

import { useAuth } from "@clerk/nextjs";
import { useConvexAuth, useQuery_experimental } from "convex/react";
import { ChevronRight, Clock3 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { answerRefreshAt, useHrClockRefresh } from "@/hooks/useHrQuery";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { formatTime } from "@/lib/dateFormat";
import { HR_CODES, ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";

export function DashboardAttendanceStatus() {
  const t = useTranslations("Home");
  const locale = useLocale();
  const access = useHrAccess();
  const { orgId, userId, isLoaded } = useAuth();
  const { isAuthenticated, isLoading } = useConvexAuth();

  const canRead =
    isLoaded &&
    isAuthenticated &&
    !isLoading &&
    access.status === "READY" &&
    access.timezoneSupported &&
    access.employee !== undefined &&
    access.permissions.includes(HR_CODES.self) &&
    Boolean(orgId && userId);
  // Re-read when the server says the status can next change on its own.
  const [refreshAt, setRefreshAt] = useState<number>();
  const clockRefresh = useHrClockRefresh(canRead, refreshAt);
  const [settledRefresh, setSettledRefresh] = useState(clockRefresh);
  const expectedClerkScope =
    canRead && orgId && userId
      ? { clerkOrgId: orgId, clerkUserId: userId }
      : null;
  const settled = useQuery_experimental({
    query: hrRefs.homeStatus,
    args: expectedClerkScope
      ? { expectedClerkScope, clockRefresh: settledRefresh }
      : "skip",
  });
  const refreshing = useQuery_experimental({
    query: hrRefs.homeStatus,
    args:
      expectedClerkScope && clockRefresh !== settledRefresh
        ? { expectedClerkScope, clockRefresh }
        : "skip",
  });
  if (refreshing.status === "success" && clockRefresh !== settledRefresh) {
    setSettledRefresh(clockRefresh);
  }
  // Keep the focused link while an equivalent subscription refreshes. Both
  // reads still use the current scope, and a refusal takes effect immediately.
  const status = refreshing.status === "pending" ? settled : refreshing;
  const answerAt =
    status.status === "success" ? answerRefreshAt(status.data) : undefined;
  if (answerAt !== refreshAt) setRefreshAt(answerAt);
  const value =
    canRead && status.status === "success" && status.data.ok
      ? status.data.value
      : null;
  if (
    !value ||
    value.kind === "NONE" ||
    value.employeeId !== access.employee?.id ||
    value.clerkScope.clerkOrgId !== orgId ||
    value.clerkScope.clerkUserId !== userId
  ) {
    return null;
  }

  const clockedIn = value.kind === "CLOCKED_IN";
  const time = formatTime(value.occurredAt, locale, value.timezone);
  return (
    <Link
      href={ROUTES.hrToday}
      className={cn(
        "-my-1.5 inline-flex min-h-touch max-w-full items-center focus-ring",
        clockedIn ? "text-success" : "text-muted",
      )}
    >
      <span
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold sm:text-sm",
          clockedIn
            ? "border-success/30 bg-success-surface"
            : "border-border bg-surface",
        )}
      >
        <Clock3 aria-hidden="true" className="size-3.5 shrink-0" />
        {t(clockedIn ? "clockedIn" : "clockedOut", { time })}
        <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
      </span>
    </Link>
  );
}
