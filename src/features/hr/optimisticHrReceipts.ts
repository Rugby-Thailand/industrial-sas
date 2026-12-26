import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import { hrRefs } from "@/lib/convex/hrApi";

/**
 * Optimistic answers for the member's own read receipts. Each one changes
 * only queries already on screen, and only where the server would accept
 * the write; Convex drops the change when the mutation settles, so a refusal
 * or failure restores the server's answer and the write's own feedback shows.
 */

type NotificationLists = {
  args: FunctionArgs<typeof hrRefs.notifications>;
  value: FunctionReturnType<typeof hrRefs.notifications> | undefined;
}[];

function readableLists(store: OptimisticLocalStore): NotificationLists {
  return store
    .getAllQueries(hrRefs.notifications)
    .filter(({ value }) => value?.ok === true && value.value.ok);
}

/** Marks one notification read on every list showing it. */
export function optimisticNotificationRead(
  store: OptimisticLocalStore,
  args: FunctionArgs<typeof hrRefs.markNotification>,
) {
  const lists = readableLists(store);
  const wasUnread = lists.some(({ value }) =>
    value?.ok && value.value.ok
      ? value.value.items.some(
          (row) => row._id === args.notificationId && row.unread,
        )
      : false,
  );
  if (!wasUnread) return;
  for (const { args: listArgs, value } of lists) {
    if (!value?.ok || !value.value.ok) continue;
    const page = value.value;
    store.setQuery(hrRefs.notifications, listArgs, {
      ...value,
      value: {
        ...page,
        // Rows stay in place, even in the unread-only view, so the row's own
        // write feedback stays mounted if the server refuses.
        items: page.items.map((row) =>
          row._id === args.notificationId ? { ...row, unread: false } : row,
        ),
        unreadCount: page.unreadCountComplete
          ? Math.max(0, page.unreadCount - 1)
          : page.unreadCount,
      },
    });
  }
}

/** Marks every shown notification read; the server bounds the real batch. */
export function optimisticNotificationsAllRead(store: OptimisticLocalStore) {
  for (const { args: listArgs, value } of readableLists(store)) {
    if (!value?.ok || !value.value.ok) continue;
    const page = value.value;
    store.setQuery(hrRefs.notifications, listArgs, {
      ...value,
      value: {
        ...page,
        items: page.items.map((row) =>
          row.unread ? { ...row, unread: false } : row,
        ),
        // A count past the server's bound may leave unread rows behind.
        unreadCount: page.unreadCountComplete ? 0 : page.unreadCount,
      },
    });
  }
}

interface ReceivedNotice {
  readonly announcement: {
    readonly _id: string;
    readonly status: string;
    readonly publishedVersion?: number;
    readonly acknowledgmentRequired: boolean;
  };
  readonly receipt: {
    readonly contentVersion: number;
    readonly readAt?: number;
    readonly acknowledgedAt?: number;
  } | null;
}

/** Records that a notice was read or confirmed wherever it is on screen. */
export function optimisticAnnouncementReceipt(
  store: OptimisticLocalStore,
  args: FunctionArgs<typeof hrRefs.recordAnnouncementReceipt>,
) {
  const acknowledge = args.action === "ACKNOWLEDGE";
  const now = Date.now();
  const recorded = <Item extends ReceivedNotice>(item: Item): Item => {
    const { announcement, receipt } = item;
    if (
      !receipt ||
      announcement._id !== args.announcementId ||
      receipt.contentVersion !== args.contentVersion ||
      announcement.publishedVersion !== args.contentVersion ||
      (announcement.status !== "PUBLISHED" &&
        announcement.status !== "ARCHIVED") ||
      (acknowledge &&
        (!announcement.acknowledgmentRequired ||
          announcement.status === "ARCHIVED"))
    )
      return item;
    return {
      ...item,
      receipt: {
        ...receipt,
        readAt: receipt.readAt ?? now,
        ...(acknowledge
          ? { acknowledgedAt: receipt.acknowledgedAt ?? now }
          : {}),
      },
    };
  };
  const query = { announcementId: args.announcementId };
  const detail = store.getQuery(hrRefs.announcementDetail, query);
  if (detail?.ok && detail.value.ok) {
    const value = recorded(detail.value);
    if (value !== detail.value)
      store.setQuery(hrRefs.announcementDetail, query, { ...detail, value });
  }
  const has = (items: readonly ReceivedNotice[]) =>
    items.some((item) => recorded(item) !== item);
  for (const { args: page, value } of store.getAllQueries(hrRefs.announcements))
    if (value?.ok && value.value.ok && has(value.value.items))
      store.setQuery(hrRefs.announcements, page, {
        ...value,
        value: { ...value.value, items: value.value.items.map(recorded) },
      });
  for (const { args: page, value } of store.getAllQueries(
    hrRefs.manageAnnouncements,
  ))
    if (value?.ok && value.value.ok && has(value.value.items))
      store.setQuery(hrRefs.manageAnnouncements, page, {
        ...value,
        value: { ...value.value, items: value.value.items.map(recorded) },
      });
}
