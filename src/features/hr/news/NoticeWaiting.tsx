"use client";

import { Megaphone } from "lucide-react";
import { useTranslations } from "next-intl";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { usePointInTimeQuery } from "@/hooks/usePointInTimeQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES } from "@/lib/navigation";

/**
 * On Today, for whoever looks after the notices: how many people have not
 * confirmed the newest pinned one. Read once, not followed, because every
 * reader's confirmation would run it again.
 */
export function NoticeWaiting() {
  return useHrCan(HR_CODES.announcements) ? <WaitingRow /> : null;
}

function WaitingRow() {
  const t = useTranslations("Hr.news");
  const { data } = usePointInTimeQuery(
    hrRefs.announcementProgress,
    {},
    { shareResultMs: 60_000 },
  );
  const value = data?.ok && data.value.ok ? data.value : undefined;
  if (!value?.notice) return null;
  const { notice, total, confirmed } = value;
  const waiting = total - confirmed;
  if (waiting <= 0) return null;
  return (
    <RowList flush>
      <ListRow
        leading={
          <Megaphone
            aria-hidden="true"
            className="size-5 shrink-0 text-muted"
          />
        }
        title={notice.title}
        facts={t("today", { count: waiting })}
        href={`${ROUTES.hrAnnouncements}?notice=${encodeURIComponent(notice.id)}&waiting=1`}
      />
    </RowList>
  );
}
