import {
  PURCHASING_NEW_REQUEST_ITEM,
  purchasingQueueItem,
  staticDestination,
} from "@/lib/navigation";
import { navigationIcon } from "@/lib/navigationIcons";
import {
  QUICK_MENU_BY_KEY,
  type QuickMenuKey,
} from "../../convex/model/home/quickMenu";

export function quickMenuTile(key: QuickMenuKey) {
  const entry = QUICK_MENU_BY_KEY.get(key)!;
  const item =
    entry.module !== "purchasing"
      ? staticDestination(entry.key)
      : entry.view === "newRequest"
        ? PURCHASING_NEW_REQUEST_ITEM
        : purchasingQueueItem(entry.view);
  return {
    ...item,
    Icon: navigationIcon(key),
    badge: entry.badge,
  };
}
