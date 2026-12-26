import { getFunctionName } from "convex/server";
import type { OptimisticLocalStore } from "convex/browser";
import { describe, expect, it } from "vitest";

import { hrRefs } from "@/lib/convex/hrApi";

import {
  optimisticAnnouncementReceipt,
  optimisticNotificationRead,
  optimisticNotificationsAllRead,
} from "./optimisticHrReceipts";

type Entry = { args: Record<string, unknown>; value: unknown };

/**
 * A local query store like Convex's: setQuery replaces an entry, and the
 * test keeps the server answers so it can model the update being dropped.
 */
function localStore(entries: Record<string, Entry[]>) {
  const server = structuredClone(entries);
  const store = {
    getQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
      entries[getFunctionName(ref)]?.find(
        (entry) => JSON.stringify(entry.args) === JSON.stringify(args),
      )?.value,
    getAllQueries: (ref: Parameters<typeof getFunctionName>[0]) =>
      entries[getFunctionName(ref)] ?? [],
    setQuery: (
      ref: Parameters<typeof getFunctionName>[0],
      args: unknown,
      value: unknown,
    ) => {
      const list = (entries[getFunctionName(ref)] ??= []);
      const entry = list.find(
        (item) => JSON.stringify(item.args) === JSON.stringify(args),
      );
      if (entry) entry.value = value;
      else list.push({ args: args as Record<string, unknown>, value });
    },
  } as unknown as OptimisticLocalStore;
  return { store, entries, server };
}

const LIST = getFunctionName(hrRefs.notifications);
const DETAIL = getFunctionName(hrRefs.announcementDetail);
const NEWS = getFunctionName(hrRefs.announcements);
const MANAGED = getFunctionName(hrRefs.manageAnnouncements);
const row = (id: string, unread: boolean) => ({
  _id: id,
  title: id,
  createdAt: 1,
  unread,
  event: "LEAVE_DECIDED",
});
const page = (
  items: ReturnType<typeof row>[],
  unreadCount: number,
  unreadCountComplete = true,
) => ({
  ok: true,
  requestId: "req",
  value: {
    ok: true,
    items,
    nextCursor: null,
    unreadCount,
    unreadCountComplete,
  },
});

describe("optimistic notification reads", () => {
  it("marks one row read on every cached list and lowers the count once", () => {
    const { store, entries, server } = localStore({
      [LIST]: [
        {
          args: { limit: 20, unreadOnly: false },
          value: page([row("n1", true), row("n2", true)], 2),
        },
        {
          args: { limit: 20, unreadOnly: true },
          value: page([row("n1", true), row("n2", true)], 2),
        },
      ],
    });
    optimisticNotificationRead(store, { requestId: "r", notificationId: "n1" });
    for (const entry of entries[LIST]!)
      expect(entry.value).toEqual(page([row("n1", false), row("n2", true)], 1));
    // The server's answers are untouched; Convex restores them if the write fails.
    expect(server[LIST]![0]!.value).toEqual(
      page([row("n1", true), row("n2", true)], 2),
    );
  });

  it("leaves lists alone for a row that is already read or not shown", () => {
    const original = page([row("n1", false)], 0);
    const { store, entries } = localStore({
      [LIST]: [{ args: { limit: 20 }, value: original }],
    });
    optimisticNotificationRead(store, { requestId: "r", notificationId: "n1" });
    optimisticNotificationRead(store, { requestId: "r", notificationId: "nx" });
    expect(entries[LIST]![0]!.value).toBe(original);
  });

  it("keeps a bounded count and refusals as they are", () => {
    const refused = { ok: true, requestId: "req", value: { ok: false } };
    const { store, entries } = localStore({
      [LIST]: [
        { args: { limit: 20 }, value: page([row("n1", true)], 500, false) },
        { args: { limit: 30 }, value: refused },
        { args: { limit: 10 }, value: undefined },
      ],
    });
    optimisticNotificationRead(store, { requestId: "r", notificationId: "n1" });
    expect(entries[LIST]![0]!.value).toEqual(
      page([row("n1", false)], 500, false),
    );
    expect(entries[LIST]![1]!.value).toBe(refused);
    expect(entries[LIST]![2]!.value).toBeUndefined();
  });

  it("marks all shown rows read and clears a complete count", () => {
    const { store, entries } = localStore({
      [LIST]: [
        {
          args: { limit: 20 },
          value: page([row("a", true), row("b", false)], 7),
        },
        { args: { limit: 21 }, value: page([row("c", true)], 600, false) },
      ],
    });
    optimisticNotificationsAllRead(store);
    expect(entries[LIST]![0]!.value).toEqual(
      page([row("a", false), row("b", false)], 0),
    );
    expect(entries[LIST]![1]!.value).toEqual(
      page([row("c", false)], 600, false),
    );
  });
});

describe("optimistic announcement receipts", () => {
  const detail = (
    overrides: Record<string, unknown> = {},
    receipt: Record<string, unknown> = {},
  ) => ({
    ok: true,
    requestId: "req",
    value: {
      ok: true,
      authorName: "HR",
      announcement: {
        _id: "a1",
        status: "PUBLISHED",
        publishedVersion: 3,
        acknowledgmentRequired: true,
        ...overrides,
      },
      receipt: { contentVersion: 3, ...receipt },
    },
  });
  const args = (action: "READ" | "ACKNOWLEDGE", contentVersion = 3) => ({
    requestId: "r",
    announcementId: "a1",
    contentVersion,
    action,
  });
  const receiptOf = (entries: Record<string, Entry[]>) =>
    (entries[DETAIL]![0]!.value as ReturnType<typeof detail>).value.receipt;

  it("marks the open announcement read, keeping an earlier read time", () => {
    const { store, entries } = localStore({
      [DETAIL]: [{ args: { announcementId: "a1" }, value: detail() }],
    });
    optimisticAnnouncementReceipt(store, args("READ"));
    expect(receiptOf(entries)).toMatchObject({ readAt: expect.any(Number) });
    expect(receiptOf(entries)).not.toHaveProperty("acknowledgedAt");

    const earlier = localStore({
      [DETAIL]: [
        { args: { announcementId: "a1" }, value: detail({}, { readAt: 5 }) },
      ],
    });
    optimisticAnnouncementReceipt(earlier.store, args("ACKNOWLEDGE"));
    expect(receiptOf(earlier.entries)).toMatchObject({
      readAt: 5,
      acknowledgedAt: expect.any(Number),
    });
  });

  it.each([
    ["the news", NEWS],
    ["the managed news", MANAGED],
  ])("marks the row in %s and leaves the other rows", (_label, list) => {
    const other = { ...detail({ _id: "a2" }).value };
    const notSent = { ...detail().value, receipt: null };
    const listOf = (...items: unknown[]) => ({
      ok: true,
      requestId: "req",
      value: { ok: true, items, nextCursor: null },
    });
    const { store, entries } = localStore({
      [list]: [
        { args: { limit: 20 }, value: listOf(detail().value, other) },
        // A notice the reader manages but never received has no receipt.
        { args: { limit: 20, cursor: "b" }, value: listOf(notSent) },
        { args: { limit: 20, cursor: "c" }, value: undefined },
      ],
    });
    optimisticAnnouncementReceipt(store, args("ACKNOWLEDGE"));
    const [mine, theirs] = (
      entries[list]![0]!.value as ReturnType<typeof listOf>
    ).value.items as [{ receipt: object }, unknown];
    expect(mine.receipt).toMatchObject({
      readAt: expect.any(Number),
      acknowledgedAt: expect.any(Number),
    });
    expect(theirs).toEqual(other);
    expect(entries[list]![1]!.value).toEqual(listOf(notSent));
    expect(entries[list]![2]!.value).toBeUndefined();
  });

  it.each([
    ["another notice", { _id: "a9" }, args("READ")],
    ["a stale version", {}, args("ACKNOWLEDGE", 2)],
    [
      "an archived acknowledgement",
      { status: "ARCHIVED" },
      args("ACKNOWLEDGE"),
    ],
    [
      "an acknowledgement nobody asked for",
      { acknowledgmentRequired: false },
      args("ACKNOWLEDGE"),
    ],
  ])("leaves %s to the server", (_label, overrides, input) => {
    const original = detail(overrides);
    const { store, entries } = localStore({
      [DETAIL]: [{ args: { announcementId: "a1" }, value: original }],
    });
    optimisticAnnouncementReceipt(store, input);
    expect(entries[DETAIL]![0]!.value).toBe(original);
  });
});
