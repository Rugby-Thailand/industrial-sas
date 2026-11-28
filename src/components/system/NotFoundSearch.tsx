"use client";

import { Search } from "lucide-react";
import { useTranslations } from "next-intl";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import {
  GlobalSearchProvider,
  useSearchControls,
} from "@/components/shell/search/GlobalSearchProvider";
import { Button } from "@/components/ui/button";

/**
 * The shell's own global search, offered on an unknown address to a signed-in
 * member of a configured app (NotFoundRecovery loads it only then). Results
 * are the member's permitted destinations; nothing is read for the address
 * itself.
 *
 * The providers stay mounted while identity is configured, so a sign-out or
 * a lost active organization closes an open dialog through its own Back
 * entry instead of orphaning it.
 * Search starts closed on a fresh mount: entries left by an earlier document
 * own no live step here, even if the search control reuses its overlay key.
 */
export function NotFoundSearch() {
  const { authenticated, organization } = useWorkspace();
  // The same condition that loads search here (see NotFoundRecovery).
  return (
    <GlobalSearchProvider enabled={authenticated && organization !== undefined}>
      <NotFoundSearchTrigger />
    </GlobalSearchProvider>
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
