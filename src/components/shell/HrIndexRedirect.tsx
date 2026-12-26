"use client";

import { useEffect } from "react";

import { useVisibleNavigation } from "@/components/shell/useVisibleNavigation";
import { RouteLoading } from "@/components/system/RouteLoading";
import { useRouter } from "@/i18n/navigation";
import { ROUTES } from "@/lib/navigation";

/**
 * HR opens on Today. Somebody whose role leaves Today out goes to the first
 * entry of their own menu instead of a page that refuses them.
 */
export function HrIndexRedirect() {
  const router = useRouter();
  const { sections, settled } = useVisibleNavigation();
  const items = sections.flatMap((section) => section.items);
  const today = items.find((item) => item.href === ROUTES.hrToday);
  const target =
    today?.href ?? (settled ? (items[0]?.href ?? ROUTES.hrToday) : undefined);
  useEffect(() => {
    if (target !== undefined) router.replace(target);
  }, [router, target]);
  return <RouteLoading />;
}
