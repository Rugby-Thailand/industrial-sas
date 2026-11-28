"use client";

import { useTranslations } from "next-intl";
import { lazy, Suspense, useState, type ComponentType } from "react";

import { useAppEnvironment } from "@/components/providers/EnvironmentProvider";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { START_HREF } from "@/components/shell/pageRecovery";
import { NavigationProgressProvider } from "@/components/system/NavigationProgress";
import { Button } from "@/components/ui/button";
import { Link, usePathname } from "@/i18n/navigation";
import { retiredRouteReplacement } from "@/lib/navigation";

// As the locale not-found boundary, this module ships with every locale
// route, public and sign-in pages included. The search stack (provider,
// dialog, intent resolver) loads only when search can be shown here. A chunk
// that fails to load leaves the public ways out, without a search button.
const NotFoundSearch = lazy<ComponentType>(() =>
  import("./NotFoundSearch")
    .then((module) => ({ default: module.NotFoundSearch }))
    .catch(() => ({ default: SearchUnavailable })),
);

function SearchUnavailable() {
  return null;
}

/**
 * The way out of an unknown address. A retired address with an audited
 * successor leads to that hub (which applies its own access check); every
 * other address offers the neutral start page. A signed-in member of an
 * active organization can also search their permitted pages from here. Nothing about the address itself
 * is shown, and nothing is read for it.
 */
export function NotFoundRecovery() {
  const t = useTranslations("NotFound");
  const labels = useTranslations("Navigation");
  const replacement = retiredRouteReplacement(usePathname());
  const environment = useAppEnvironment();
  const { authenticated, organization } = useWorkspace();
  const configured =
    environment.backendConfigured && environment.identityConfigured;
  // Load search for a signed-in member of an active organization only (a
  // member without one, ACTIVE_ORGANIZATION_MISSING, has nothing to search).
  // Once loaded it stays mounted, so a sign-out closes an open dialog
  // through its own entry.
  const [searchable, setSearchable] = useState(false);
  if (configured && authenticated && organization && !searchable)
    setSearchable(true);
  // The shared history tracker mounts with the page, not with the optional
  // search chunk, so a way out taken before search loads keeps app depth and
  // the destination's header Back.
  return (
    <NavigationProgressProvider>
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
        {searchable ? (
          <Suspense fallback={null}>
            <NotFoundSearch />
          </Suspense>
        ) : null}
      </div>
    </NavigationProgressProvider>
  );
}
