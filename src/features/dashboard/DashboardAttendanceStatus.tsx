"use client";

import { useAuth } from "@clerk/nextjs";
import { useConvexAuth, useQuery_experimental } from "convex/react";
import { ChevronRight, Clock3 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { formatTime } from "@/features/hr/format";
import { useHrClockRefresh } from "@/hooks/useHrQuery";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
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
  const clockRefresh = useHrClockRefresh(canRead);
  const status = useQuery_experimental({
    query: hrRefs.homeStatus,
    args:
      canRead && orgId && userId
        ? {
            expectedClerkScope: { clerkOrgId: orgId, clerkUserId: userId },
            clockRefresh,
          }
        : "skip",
  });
  const value =
    canRead && status.status === "success" && status.data.ok
      ? status.data.value
      : null;
  if (
    !value ||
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
        "inline-flex min-h-touch max-w-full items-center focus-ring",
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
