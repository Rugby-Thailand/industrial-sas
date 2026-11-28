"use client";

import { useCallback, useState, type ReactNode } from "react";

import { HrNotificationsScreen } from "@/features/hr/NotificationsScreen";
import { PackingReadFixtureContext } from "./storageConvexStub";

/** Synthetic, in-browser notifications: no backend, no real records. */
const BASE = Date.UTC(2026, 10, 20, 2);
const initial = Array.from({ length: 20 }, (_, index) => ({
  _id: `fixture-notification-${index + 1}`,
  title: `Synthetic notice ${index + 1}`,
  createdAt: BASE - index * 3_600_000,
  unread: index % 3 !== 2,
  event: "ANNOUNCEMENT_PUBLISHED",
  announcementId: `fixture-announcement-${index + 1}`,
}));

export function NotificationsFixture(): ReactNode {
  const [rows, setRows] = useState(initial);
  const read = useCallback(
    (name: string, args: unknown) => {
      const input = args as {
        readonly unreadOnly?: boolean;
        readonly notificationId?: string;
      };
      if (name === "hr/notifications:list") {
        const items = rows.filter((row) => !input.unreadOnly || row.unread);
        const unread = rows.filter((row) => row.unread).length;
        return {
          ok: true,
          value: {
            ok: true,
            items,
            nextCursor: null,
            unreadCount: unread,
            unreadCountComplete: true,
          },
        };
      }
      if (name === "hr/notifications:markOne") {
        setRows((current) =>
          current.map((row) =>
            row._id === input.notificationId ? { ...row, unread: false } : row,
          ),
        );
        return { ok: true, value: { written: true } };
      }
      return undefined;
    },
    [rows],
  );
  return (
    <PackingReadFixtureContext.Provider value={read}>
      <HrNotificationsScreen />
    </PackingReadFixtureContext.Provider>
  );
}
