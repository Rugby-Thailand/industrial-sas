"use client";

import { CheckCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { CursorPagination } from "@/components/system/CursorPagination";
import { OutcomeGate } from "@/components/system/DataGate";
import { ListRow, RowList } from "@/components/ui/ListRow";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useQuery } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import { HrInlineError } from "../HrShared";
import { useHrCursorStack } from "../HrPagedList";
import { useNoticeTime } from "./notice";

/** Everybody a notice went to, with when each read and confirmed it. */
export function RecipientsSheet({
  announcementId,
  open,
  onOpenChange,
}: {
  readonly announcementId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("Hr.news");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className="max-w-md gap-0 data-[side=right]:w-full"
        closeLabel={t("recipients.close")}
        aria-describedby={undefined}
      >
        <Recipients announcementId={announcementId} />
      </SheetContent>
    </Sheet>
  );
}

function Recipients({ announcementId }: { readonly announcementId: string }) {
  const t = useTranslations("Hr.news.recipients");
  const menu = useTranslations("Hr.news.menu");
  const time = useNoticeTime();
  const [cursors, , nav] = useHrCursorStack("announcement-receipts", {
    announcementId,
  });
  const cursor = cursors.at(-1);
  const outcome = useQuery(hrRefs.announcementReceipts, {
    announcementId,
    limit: 30,
    ...(cursor ? { cursor } : {}),
  });
  const count =
    outcome?.ok && outcome.value.ok ? outcome.value.recipientCount : undefined;
  return (
    <>
      <SheetHeader className="shrink-0 border-b border-border pr-14">
        <SheetTitle>
          {count === undefined ? menu("recipients") : t("title", { count })}
        </SheetTitle>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-2">
        <OutcomeGate outcome={outcome}>
          {({ value }) =>
            value.ok ? (
              <>
                <RowList flush>
                  {value.items.map((person) => (
                    <ListRow
                      key={person._id}
                      title={person.employeeName}
                      facts={
                        person.acknowledgedAt !== undefined
                          ? t("confirmed", {
                              at: time.dayAndTime(person.acknowledgedAt),
                            })
                          : person.readAt !== undefined
                            ? t("read", { at: time.dayAndTime(person.readAt) })
                            : t("unread")
                      }
                      status={
                        person.acknowledgedAt === undefined ? null : (
                          <CheckCheck
                            aria-hidden="true"
                            className="size-4 text-success"
                          />
                        )
                      }
                    />
                  ))}
                </RowList>
                <CursorPagination
                  {...nav.controls(value.nextCursor)}
                  label={menu("recipients")}
                />
              </>
            ) : (
              <HrInlineError code={value.code} />
            )
          }
        </OutcomeGate>
      </div>
    </>
  );
}
