"use client";

import { useAuth } from "@clerk/nextjs";
import { useQuery_experimental } from "convex/react";
import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { CountPill } from "@/components/shell/entryCounts";
import { Button } from "@/components/ui/button";
import { Link, usePathname } from "@/i18n/navigation";
import { clientRef } from "@/lib/convex/clientRef";
import { HR_CODES, ROUTES, isActivePath } from "@/lib/navigation";
import { api } from "../../../convex/_generated/api";
import {
  sameClerkScope,
  unreadBadgeText,
} from "../../../convex/model/home/quickMenu";

const unreadRef = clientRef(api.hr.notifications.unreadSummary);

/** HR notifications, one tap from every page, for people with HR access. */
export function NotificationBell() {
  const hr = useHrAccess();
  return hr.status === "READY" && hr.permissions.includes(HR_CODES.self) ? (
    <UnreadBell />
  ) : null;
}

function UnreadBell() {
  const t = useTranslations("Navigation");
  const pathname = usePathname();
  const { userId, orgId } = useAuth();
  const scope =
    userId && orgId ? { clerkUserId: userId, clerkOrgId: orgId } : null;
  // Home reads the same counts with the same arguments, so both share one
  // subscription.
  const unread = useQuery_experimental({
    query: unreadRef,
    args: scope ? { expectedClerkScope: scope } : "skip",
  });
  const total =
    scope !== null &&
    unread.status === "success" &&
    unread.data.ok &&
    sameClerkScope(unread.data.value.clerkScope, scope)
      ? unread.data.value.total
      : 0;
  const count = unreadBadgeText(total);
  const active = isActivePath(pathname, ROUTES.hrNotifications);
  const label =
    count === null
      ? t("hrNotifications")
      : t("notificationsUnread", { number: count });
  return (
    <Button
      asChild
      variant="ghost"
      size="icon"
      className="w-auto min-w-9 shrink-0 gap-0.5 px-1.5 text-muted hover:text-text aria-[current=page]:text-link"
    >
      <Link
        href={ROUTES.hrNotifications}
        aria-label={label}
        title={label}
        aria-current={active ? "page" : undefined}
        data-testid="notification-bell"
      >
        <Bell aria-hidden="true" className="size-[1.125rem]" />
        {count === null ? null : <CountPill text={count} />}
      </Link>
    </Button>
  );
}
