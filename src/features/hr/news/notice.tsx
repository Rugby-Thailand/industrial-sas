"use client";

import { useLocale } from "next-intl";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { businessDateIn, formatBusinessDate, formatDateTime } from "../format";

export interface NoticeAudience {
  readonly mode: "ORGANIZATION" | "SITES";
  readonly warehouseIds: readonly string[];
}
export interface Notice {
  readonly _id: string;
  readonly title: string;
  readonly body: string;
  readonly status: "DRAFT" | "SCHEDULED" | "PUBLISHED" | "ARCHIVED";
  readonly version: number;
  readonly publishedVersion?: number;
  readonly publishedAt?: number;
  readonly publishAt?: number;
  readonly scheduleError?: string;
  readonly pinned: boolean;
  readonly acknowledgmentRequired: boolean;
  readonly audience: NoticeAudience;
  readonly replacesId?: string;
}
export interface NoticeReceipt {
  readonly contentVersion: number;
  readonly readAt?: number;
  readonly acknowledgedAt?: number;
}
export interface NoticeItem {
  readonly announcement: Notice;
  /** The reader's own; null for a notice that was not sent to them. */
  readonly receipt: NoticeReceipt | null;
  readonly authorName: string | null;
  /** The reader may see who confirmed, and change it. */
  readonly manageable?: boolean;
}

const rank = ({ status, pinned }: Notice) =>
  status === "DRAFT" || status === "SCHEDULED"
    ? 0
    : status === "PUBLISHED" && pinned
      ? 1
      : 2;

/** One page in reading order: not sent yet, pinned, then newest first. */
export const inReadingOrder = (items: readonly NoticeItem[]) =>
  [...items].sort(
    (a, b) =>
      rank(a.announcement) - rank(b.announcement) ||
      (b.announcement.publishedAt ?? 0) - (a.announcement.publishedAt ?? 0),
  );

/** When something happened to a notice: its day, or its day and time. */
export function useNoticeTime() {
  const locale = useLocale();
  const zone = useHrAccess().timezone ?? "Asia/Bangkok";
  return {
    day: (at: number) =>
      formatBusinessDate(businessDateIn(at, zone), locale, {
        weekday: true,
        short: true,
      }),
    dayAndTime: (at: number) => formatDateTime(at, locale, zone),
  };
}
export function NoticeTime({ at }: { readonly at: number | undefined }) {
  const { dayAndTime } = useNoticeTime();
  return at === undefined ? null : (
    <time dateTime={new Date(at).toISOString()}>{dayAndTime(at)}</time>
  );
}
