"use client";

import { useTranslations } from "next-intl";
import { lazy, Suspense } from "react";

import { START_HREF } from "@/components/shell/pageRecovery";
import { Button } from "@/components/ui/button";
import { Link, usePathname } from "@/i18n/navigation";
import { retiredRouteReplacement } from "@/lib/navigation";

// As the locale not-found boundary, this module ships with every locale
// route, public and sign-in pages included. The search stack (provider,
// dialog, intent resolver) loads only when an unknown address renders.
const NotFoundSearch = lazy(() =>
  import("./NotFoundSearch").then((module) => ({
    default: module.NotFoundSearch,
  })),
);

/**
 * The way out of an unknown address. A retired address with an audited
 * successor leads to that hub (which applies its own access check); every
 * other address offers the neutral start page. A signed-in member can also
 * search their permitted pages from here. Nothing about the address itself
 * is shown, and nothing is read for it.
 */
export function NotFoundRecovery() {
  const t = useTranslations("NotFound");
  const labels = useTranslations("Navigation");
  const replacement = retiredRouteReplacement(usePathname());
  return (
    <div className="flex flex-wrap gap-2">
      {replacement ? (
        <>
          <p
            className="w-full text-sm text-muted"
            data-testid="not-found-moved"
          >
            {t("moved", { label: labels(replacement.labelKey) })}
          </p>
          <Button asChild className="w-fit">
            <Link href={replacement.href} data-testid="not-found-replacement">
              {t("movedAction", { label: labels(replacement.labelKey) })}
            </Link>
          </Button>
        </>
      ) : null}
      <Button
        asChild
        variant={replacement ? "outline" : "default"}
        className="w-fit"
      >
        <Link href={START_HREF} data-testid="not-found-action">
          {t("action")}
        </Link>
      </Button>
      <Suspense fallback={null}>
        <NotFoundSearch />
      </Suspense>
    </div>
  );
}
