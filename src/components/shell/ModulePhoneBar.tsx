"use client";

import type { RefObject } from "react";
import type { LucideIcon } from "lucide-react";
import { useLinkStatus } from "next/link";
import { useTranslations } from "next-intl";

import { CountPill, useEntryCount } from "@/components/shell/entryCounts";
import { activeMenuItem } from "@/components/shell/sidebarEntries";
import { useVisibleNavigation } from "@/components/shell/useVisibleNavigation";
import { useSlidingMark } from "@/components/ui/useSlidingMark";
import { useSidebar } from "@/components/ui/sidebar";
import { useKeyboardOpen } from "@/hooks/useKeyboardOpen";
import { Link, usePathname } from "@/i18n/navigation";
import { useQueryParams } from "@/lib/deepLink";
import {
  MODULE_LABEL_KEYS,
  moduleOf,
  modulePlaces,
} from "@/lib/moduleNavigation";
import type { NavigationItem } from "@/lib/navigation";
import { navigationIcon } from "@/lib/navigationIcons";
import { cn } from "@/lib/utils";

/**
 * The bar's row under the page. `globals.css` gives its height to what is
 * fixed to the bottom of the screen, so an action bar sits on top of it.
 */
const ROW =
  "h-module-bar shrink-0 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden max-md:group-has-data-covers-page/inset:hidden print:hidden [@media(max-height:30rem)]:hidden";

/**
 * The phone's bottom bar: two to five places of the module that is open, from
 * the same permitted entries as the menu on the left, which has the rest. It
 * is a row of its own, so it never lies over the page or the storage map, and
 * it makes room for the keyboard and for a phone held sideways.
 */
export function ModulePhoneBar() {
  const t = useTranslations("Navigation");
  const { isMobile } = useSidebar();
  const pathname = usePathname();
  const params = useQueryParams();
  const { sections, settled } = useVisibleNavigation();
  const keyboard = useKeyboardOpen();
  const appModule = moduleOf(pathname);
  const active =
    appModule && isMobile && settled && !keyboard
      ? activeMenuItem(pathname, params.get("view"), sections)
      : null;
  const mark = useSlidingMark(active?.key);
  if (appModule === null || keyboard) return null;
  // The places depend on every grant, so the row keeps its height until all
  // are known and the page above it never jumps.
  if (!isMobile || !settled)
    return <div aria-hidden="true" data-module-bar="" className={ROW} />;
  const places = modulePlaces(
    appModule,
    sections.flatMap((section) => section.items),
  );
  if (places.length === 0) return null;
  return (
    <nav
      aria-label={t("moduleMenu", { module: t(MODULE_LABEL_KEYS[appModule]) })}
      data-module-bar=""
      className={ROW}
    >
      <ul className="mx-auto flex h-full max-w-lg items-stretch px-1">
        {places.map((item) => (
          <li key={item.key} className="min-w-0 flex-1">
            <Place
              item={item}
              Icon={navigationIcon(item.key)}
              mark={item.key === active?.key ? mark : undefined}
            />
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Place({
  item,
  Icon,
  mark,
}: {
  readonly item: NavigationItem;
  readonly Icon: LucideIcon;
  readonly mark: RefObject<HTMLSpanElement | null> | undefined;
}) {
  const t = useTranslations("Navigation");
  const active = mark !== undefined;
  const count = useEntryCount(item.key);
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group/place relative flex h-full flex-col items-center justify-center gap-px rounded-md text-[11px] leading-[1.5] -outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
        active ? "font-semibold text-link" : "font-medium text-muted",
      )}
    >
      <PlaceLine mark={mark} />
      <span className="relative motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-active/place:-translate-y-1 motion-safe:group-active/place:duration-75">
        <Icon aria-hidden="true" className="size-5" />
        {count === null ? null : (
          <CountPill text={count} className="absolute top-0 left-full ml-0.5" />
        )}
      </span>
      <span className="max-w-full truncate">
        {t(`bar.${item.barKey ?? item.key}`)}
      </span>
      {count === null ? null : (
        <>
          {" "}
          <span className="sr-only">
            {t("waitingCount", { number: count })}
          </span>
        </>
      )}
    </Link>
  );
}

/** The mark of the current place; a tapped one shows it at once, paler. */
function PlaceLine({
  mark,
}: {
  readonly mark: RefObject<HTMLSpanElement | null> | undefined;
}) {
  const { pending } = useLinkStatus();
  return (
    <span
      ref={mark}
      aria-hidden="true"
      className={cn(
        "absolute top-0 h-0.5 w-7 rounded-b-full bg-link transition-none",
        !mark && (pending ? "opacity-50" : "invisible"),
      )}
    />
  );
}
