import { useTranslations } from "next-intl";
import { useCallback } from "react";

import { useGrantedPermissions } from "@/components/shell/search/useGrantedPermissions";
import { namedFor } from "@/lib/entryNames";

/** What an entry is called for the person who is signed in. */
export function useEntryLabel() {
  const t = useTranslations("Navigation");
  const granted = useGrantedPermissions();
  return useCallback(
    (item: { readonly key: string; readonly labelKey: string }) =>
      t(namedFor(item, granted).labelKey),
    [granted, t],
  );
}
