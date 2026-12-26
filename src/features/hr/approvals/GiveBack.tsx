"use client";

import { CalendarMinus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { Input } from "@/components/ui/input";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { WriteFeedback } from "../HrShared";
import { shortDate } from "../parts/shortDate";
import { FIELD_LINE } from "../requests/look";
import { useHrWrite, type HrWriteState } from "../useHrWrite";

/** The server's shortest reason, so none is sent only to come back. */
const MIN_REASON = 3;

/**
 * HR gives days of approved leave back, also once the leave has started.
 * What the days cost returns to the person's own leave.
 */
export function GiveBack({
  id,
  version,
  dates,
}: {
  readonly id: string;
  readonly version: number;
  readonly dates: readonly string[];
}) {
  const t = useTranslations("Hr.leaveReview");
  const locale = useLocale();
  const button = useRef<HTMLButtonElement>(null);
  const adjust = useMutation(hrRefs.adjustLeave);
  const write = useHrWrite(`leave-adjust:${id}`);
  const hintId = useId();
  const [open, setOpen] = useState(false);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const [reason, setReason] = useState("");
  // One day needs no choice, and a day given back meanwhile is none.
  const chosen =
    dates.length === 1 ? dates : dates.filter((date) => ticked.includes(date));
  const close = () => {
    setOpen(false);
    setTicked([]);
    setReason("");
  };
  // Closing the form puts the focus back where it was opened.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) button.current?.focus();
    wasOpen.current = open;
  }, [open]);
  useDraftGuard(
    open && (ticked.length > 0 || reason !== ""),
    close,
    write.pending,
  );
  const done = (result: HrWriteState<unknown>) => {
    if (result.kind === "SAVED") close();
  };
  const missing =
    chosen.length === 0
      ? "day"
      : reason.trim().length < MIN_REASON
        ? "reason"
        : null;
  return (
    <div className="space-y-2 text-sm leading-6">
      {open ? (
        <form
          noValidate
          aria-label={t("giveBack")}
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (missing !== null || write.locked) return;
            void write
              .submit((requestId) =>
                adjust({
                  requestId,
                  leaveRequestId: id,
                  expectedVersion: version,
                  restoreDates: [...chosen],
                  reason: reason.trim(),
                }),
              )
              .then(done);
          }}
        >
          <fieldset disabled={write.locked}>
            <legend className="font-semibold text-text">{t("which")}</legend>
            <div className="flex flex-wrap gap-x-5">
              {dates.map((date) => (
                <CheckboxField
                  key={date}
                  label={shortDate(date, locale, { weekday: true })}
                  checked={chosen.includes(date)}
                  onChange={(event) =>
                    setTicked(
                      event.target.checked
                        ? [...ticked, date]
                        : ticked.filter((other) => other !== date),
                    )
                  }
                />
              ))}
            </div>
          </fieldset>
          <Input
            aria-label={t("reason")}
            placeholder={t("reason")}
            value={reason}
            maxLength={1000}
            disabled={write.locked}
            className={FIELD_LINE}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            {missing === null ? null : (
              <p id={hintId} className="text-muted">
                {t(`missing.${missing}`)}
              </p>
            )}
            <Button
              type="button"
              variant="ghost"
              disabled={write.pending}
              onClick={close}
            >
              {t("cancel")}
            </Button>
            <Button
              type="submit"
              pending={write.pending}
              disabled={write.locked || missing !== null}
              aria-describedby={missing === null ? undefined : hintId}
            >
              {t("save", { days: chosen.length })}
            </Button>
          </div>
        </form>
      ) : (
        <Button
          ref={button}
          type="button"
          variant="ghost"
          className="-ml-3 text-link"
          disabled={write.locked}
          onClick={() => {
            write.reset();
            setOpen(true);
          }}
        >
          <CalendarMinus aria-hidden="true" />
          {t("giveBack")}
        </Button>
      )}
      <WriteFeedback
        state={write.state}
        onRetry={() => void write.retry().then(done)}
      />
    </div>
  );
}
