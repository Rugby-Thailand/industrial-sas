"use client";

import { Paperclip } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { correctionMarks } from "../approvals/correctionMarks";
import { formatTime } from "../format";
import { useHrError } from "../HrShared";
import { DayStrip, fitsWeek } from "../parts/DayStrip";
import { axisOf } from "../parts/dayLine";
import { TimeBar } from "../parts/TimeBar";
import { useSignedFile } from "../person/useSignedFile";
import { AskedFor } from "./AskedFor";
import { RequestHistory } from "./RequestHistory";
import { RequestStatus } from "./RequestStatus";
import { useRequestWords } from "./useRequestWords";

/** A request with everything that happened to it, whoever reads it. */
export type Story = Pick<
  Extract<RefValue<typeof hrRefs.myRequest>, { readonly ok: true }>,
  | "today"
  | "timezone"
  | "item"
  | "attachments"
  | "leave"
  | "day"
  | "history"
  | "earlier"
>;

/** What is asked for, where it is now, and why. */
export function RequestFacts({ story }: { readonly story: Story }) {
  const { item, today } = story;
  const words = useRequestWords(today);
  return (
    <div className="space-y-2 text-sm leading-6">
      <h2 className="text-lg leading-7 font-semibold wrap-anywhere text-text">
        {words.title(item)}
      </h2>
      <RequestStatus item={item} />
      {item.source === "REQUEST" ? (
        <AskedFor item={item} today={today} />
      ) : (
        <Picture story={story} />
      )}
      {[item.reason, item.source === "LEAVE" ? item.evidence : undefined].map(
        (text, index) =>
          text ? (
            <p
              key={index}
              className="wrap-anywhere whitespace-pre-line text-text"
            >
              {text}
            </p>
          ) : null,
      )}
      <Files story={story} />
    </div>
  );
}

/** What happened to it, and what it was before it was corrected. */
export function RequestPast({
  story: { item, history, earlier, timezone, today },
}: {
  readonly story: Story;
}) {
  const t = useTranslations("Hr.oneRequest");
  const words = useRequestWords(today);
  return (
    <>
      <RequestHistory
        // Why it was asked for stands above already.
        entries={history.map((entry) =>
          entry.reason === item.reason
            ? { ...entry, reason: undefined }
            : entry,
        )}
        timezone={timezone}
        today={today}
      />
      {earlier.length === 0 ? null : (
        <section className="space-y-2 text-sm leading-6">
          <h2 className="font-semibold text-text">{t("earlier")}</h2>
          <ol className="space-y-2">
            {earlier.map((before) => (
              <li key={before.sentAt} className="wrap-anywhere">
                <p className="text-text">
                  {[
                    words.leave(before.type, before),
                    t("days", { days: before.days }),
                  ].join(" · ")}
                </p>
                <p className="whitespace-pre-line text-muted">
                  {before.reason}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}

/** The days or the times asked for, drawn, with the words beside them. */
function Picture({
  story: { item, leave, day, timezone },
}: {
  readonly story: Story;
}) {
  const t = useTranslations("Hr.oneRequest");
  const locale = useLocale();
  if (item.source === "LEAVE" && leave !== null) {
    const words = [
      item.partial === undefined
        ? null
        : `${item.partial.startTime}–${item.partial.endTime}`,
      t("days", { days: item.days }),
      item.days === 0 || leave.paidDays === item.days
        ? null
        : t("paidDays", { days: leave.paidDays }),
    ]
      .filter((word) => word !== null)
      .join(" · ");
    return (
      <Drawn words={words}>
        {fitsWeek(item.from, item.to) ? (
          <DayStrip
            from={item.from}
            dates={leave.dates}
            locale={locale}
            label={words}
            className="w-44"
          />
        ) : null}
      </Drawn>
    );
  }
  if (item.source === "CORRECTION" && day !== null) {
    const time = (at: number) => formatTime(at, locale, timezone);
    const words = t("asked", {
      from: time(item.startAt),
      to: time(item.endAt),
    });
    const marks = correctionMarks(
      {
        businessDate: item.from,
        proposed: { startAt: item.startAt, endAt: item.endAt },
        ...day,
      },
      timezone,
    );
    return (
      <Drawn words={words}>
        <TimeBar marks={marks} axis={axisOf(marks)} label={words} />
      </Drawn>
    );
  }
  return null;
}

function Drawn({
  words,
  children,
}: {
  readonly words: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="max-w-md space-y-1.5">
      {children}
      <p className="font-medium text-text tabular-nums">{words}</p>
    </div>
  );
}

function Files({ story: { item, attachments } }: { readonly story: Story }) {
  const t = useTranslations("Hr.oneRequest");
  const message = useHrError();
  const leave = useMutation(hrRefs.openLeaveAttachment);
  const request = useMutation(hrRefs.openRequestAttachment);
  const { open, pending, failed } = useSignedFile((attachmentId) =>
    item.source === "LEAVE"
      ? leave({
          leaveRequestId: item.id,
          attachmentId: attachmentId as never,
        })
      : request({ id: item.id as never, attachmentId: attachmentId as never }),
  );
  if (attachments.length === 0) return null;
  return (
    <>
      <ul className="flex flex-wrap gap-x-2">
        {attachments.map((file) => (
          <li key={file.id} className="max-w-full">
            <Button
              type="button"
              variant="ghost"
              className="-ml-3 h-auto max-w-full justify-start text-left whitespace-normal text-link dense:-ml-2.5"
              disabled={pending !== null}
              aria-label={t("file", { name: file.fileName })}
              onClick={() => void open(file.id)}
            >
              <Paperclip aria-hidden="true" />
              <span className="min-w-0 wrap-anywhere">{file.fileName}</span>
            </Button>
          </li>
        ))}
      </ul>
      {failed === null ? null : (
        <p role="alert" className="text-danger">
          {message(failed)}
        </p>
      )}
    </>
  );
}
