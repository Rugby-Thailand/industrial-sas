"use client";

import { History } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRecentDestinations } from "@/components/shell/search/recent";
import { useEntryLabel } from "@/components/shell/useEntryLabel";
import { Link } from "@/i18n/navigation";
import { quickMenuTile } from "@/lib/quickMenuCatalog";
import {
  isQuickMenuKey,
  type QuickMenuKey,
} from "../../../convex/model/home/quickMenu";

export function DashboardRecent({
  availableKeys,
}: {
  readonly availableKeys: readonly QuickMenuKey[];
}) {
  const t = useTranslations("Home.recent");
  const label = useEntryLabel();
  const recent = useRecentDestinations().flatMap((key) =>
    isQuickMenuKey(key) && availableKeys.includes(key) ? [key] : [],
  );
  if (!recent.length) return null;
  return (
    <section
      data-home-recent=""
      aria-labelledby="home-recent-heading"
      className="min-w-0"
    >
      <h2
        id="home-recent-heading"
        className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted"
      >
        <History aria-hidden className="size-4" />
        {t("title")}
      </h2>
      <ul className="flex flex-wrap gap-2">
        {recent.map((key) => {
          const tile = quickMenuTile(key);
          const { href, Icon } = tile;
          return (
            <li key={key}>
              <Link
                href={href}
                className="inline-flex min-h-touch items-center gap-2 rounded-full border border-border bg-surface px-3 text-sm font-medium text-text focus-ring hover:border-link"
              >
                <Icon aria-hidden className="size-4 text-muted" />
                {label(tile)}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
