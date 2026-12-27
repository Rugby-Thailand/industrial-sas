import { useGrantedPermissions } from "@/components/shell/search/useGrantedPermissions";
import { isSwitchedOff } from "@/lib/navigation";
import type { QuickMenuKey } from "../../../convex/model/home/quickMenu";

/**
 * A place that the chosen warehouse switched off is not drawn, but stays
 * pinned, so it is back when the switch is.
 */
export function useShownTiles() {
  const granted = useGrantedPermissions();
  const shownTile = (key: QuickMenuKey) => !isSwitchedOff(key, granted);
  /** The edited pins, with the ones nobody could see still in their places. */
  const withPins = <Draft extends { readonly pinned: readonly QuickMenuKey[] }>(
    draft: Draft | null,
    edited: readonly QuickMenuKey[],
  ): Draft | null => {
    if (!draft) return null;
    const pinned = [...edited];
    draft.pinned.forEach((key, index) => {
      if (!shownTile(key)) pinned.splice(index, 0, key);
    });
    return { ...draft, pinned };
  };
  return { shownTile, withPins };
}
