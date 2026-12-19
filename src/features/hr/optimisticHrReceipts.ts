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

/** Records an announcement read or acknowledgement on its open detail. */
export function optimisticAnnouncementReceipt(
  store: OptimisticLocalStore,
  args: FunctionArgs<typeof hrRefs.recordAnnouncementReceipt>,
) {
  const query = { announcementId: args.announcementId };
  const outcome = store.getQuery(hrRefs.announcementDetail, query);
  if (!outcome?.ok || !outcome.value.ok) return;
  const { announcement, receipt } = outcome.value;
  const acknowledge = args.action === "ACKNOWLEDGE";
  if (
    receipt.contentVersion !== args.contentVersion ||
    announcement.publishedVersion !== args.contentVersion ||
    (announcement.status !== "PUBLISHED" &&
      announcement.status !== "ARCHIVED") ||
    (acknowledge &&
      (!announcement.acknowledgmentRequired ||
        announcement.status === "ARCHIVED"))
  )
    return;
  const now = Date.now();
  store.setQuery(hrRefs.announcementDetail, query, {
    ...outcome,
    value: {
      ...outcome.value,
      receipt: {
        ...receipt,
        readAt: receipt.readAt ?? now,
        ...(acknowledge
          ? { acknowledgedAt: receipt.acknowledgedAt ?? now }
          : {}),
      },
    },
  });
}
