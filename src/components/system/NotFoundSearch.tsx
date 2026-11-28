"use client";

import { Search } from "lucide-react";
import { useTranslations } from "next-intl";

import { useAppEnvironment } from "@/components/providers/EnvironmentProvider";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import {
  GlobalSearchProvider,
  useSearchControls,
} from "@/components/shell/search/GlobalSearchProvider";
import { NavigationProgressProvider } from "@/components/system/NavigationProgress";
import { Button } from "@/components/ui/button";

/**
 * The shell's own global search, offered on an unknown address to a signed-in
 * member. Results are the member's permitted destinations; nothing is read for
 * the address itself. Signed out, or without a configured identity, nothing
 * is rendered and the public ways out remain.
 *
 * The providers stay mounted while identity is configured, so a sign-out
 * closes an open dialog through its own Back entry instead of orphaning it.
 * Search starts closed on a fresh mount. Retire history entries left by the
 * earlier document, even if the search control reuses its overlay key.
 */
export function NotFoundSearch() {
  const environment = useAppEnvironment();
  const { authenticated } = useWorkspace();
  if (!environment.backendConfigured || !environment.identityConfigured)
    return null;
  return (
    <NavigationProgressProvider retireInitialOverlays>
      <GlobalSearchProvider enabled={authenticated}>
        <NotFoundSearchTrigger />
      </GlobalSearchProvider>
    </NavigationProgressProvider>
  );
}

function NotFoundSearchTrigger() {
  const t = useTranslations("Search");
  const controls = useSearchControls();
  if (controls === null) return null;
  return (
    <Button
      type="button"
      variant="outline"
      className="w-fit"
      aria-haspopup="dialog"
      onClick={(event) => {
        // Safari does not focus a clicked button; the dialog returns focus here.
        event.currentTarget.focus();
        controls.open("SEARCH");
      }}
      data-testid="not-found-search"
    >
      <Search aria-hidden="true" />
      {t(controls.canSearchPeople ? "triggerLabelPeople" : "triggerLabel")}
    </Button>
  );
}
