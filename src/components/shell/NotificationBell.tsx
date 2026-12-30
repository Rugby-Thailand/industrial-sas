"use client";

import { useAuth } from "@clerk/nextjs";
import { useQuery_experimental } from "convex/react";
import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { CountPill } from "@/components/shell/entryCounts";
import { Button } from "@/components/ui/button";
import { Link, usePathname } from "@/i18n/navigation";
import { clientRef } from "@/lib/convex/clientRef";
import { HR_CODES, ROUTES, isActivePath } from "@/lib/navigation";
import { api } from "../../../convex/_generated/api";
import {
  type QuickMenuClerkScope,
  sameClerkScope,
  unreadBadgeText,
} from "../../../convex/model/home/quickMenu";

const unreadRef = clientRef(api.hr.notifications.unreadSummary);

/** HR notifications, one tap from every page, for people with HR access. */
export function NotificationBell() {
  const hr = useHrAccess();
  const { userId, orgId } = useAuth();
  if (hr.status !== "READY" || !hr.permissions.includes(HR_CODES.self))
    return null;
  return (
    <UnreadBell
      key={`${orgId}:${userId}`}
      scope={
        userId && orgId ? { clerkUserId: userId, clerkOrgId: orgId } : null
      }
    />
  );
}

function UnreadBell({ scope }: { readonly scope: QuickMenuClerkScope | null }) {
  const t = useTranslations("Navigation");
  const pathname = usePathname();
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
      : null;
  const count = unreadBadgeText(total ?? 0);
  const bell = useRef<SVGSVGElement>(null);
  const badge = useRef<HTMLSpanElement>(null);
  const previous = useRef<number | null>(null);

  useEffect(() => {
    const before = previous.current;
    previous.current = total;
    // A first answer, including after a reconnect, is a baseline.
    if (
      before === null ||
      total === null ||
      total <= before ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const ring = bell.current?.animate?.(
      [0, 18, -14, 9, -5, 0].map((angle) => ({
        transform: `rotate(${angle}deg)`,
      })),
      { duration: 460, easing: "ease-out" },
    );
    const pop = badge.current?.animate?.(
      [
        { transform: "scale(.65)" },
        { transform: "scale(1.12)" },
        { transform: "none" },
      ],
      { duration: 300, easing: "ease-out" },
    );
    return () => {
      ring?.cancel();
      pop?.cancel();
    };
  }, [total]);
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
        <Bell
          ref={bell}
          aria-hidden="true"
          className="size-[1.125rem] origin-top"
        />
        {count === null ? null : <CountPill ref={badge} text={count} />}
      </Link>
    </Button>
  );
}
