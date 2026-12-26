"use client";

import { Pencil, Undo2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/ListRow";
import { Link } from "@/i18n/navigation";

import { WriteFeedback } from "../HrShared";
import { InlineAsk } from "../parts/InlineAsk";
import { baht } from "../parts/money";
import { RowIcon } from "../parts/RowIcon";
import {
  correctHref,
  FIELD_LINE,
  KIND_ICON,
  requestHref,
  takesCorrection,
  type MyRequest,
} from "./look";
import { RequestStatus } from "./RequestStatus";
import { useCancel } from "./useCancel";
import { useRequestWords } from "./useRequestWords";

/** How much money a request is about, where it is about money. */
const amountOf = (item: MyRequest): number | null =>
  item.source !== "REQUEST"
    ? null
    : item.details.kind === "EXPENSE"
      ? item.details.totalSatang
      : item.details.kind === "ADVANCE"
        ? item.details.amountSatang
        : null;

/** One sent request: where it is, and what its sender may still do. */
export function SentRow({
  item,
  employeeId,
  today,
}: {
  readonly item: MyRequest;
  readonly employeeId: string;
  readonly today: string;
}) {
  const t = useTranslations("Hr.requestForm");
  const words = useRequestWords();
  const cancel = useCancel(item, employeeId, today);
  const button = useRef<HTMLButtonElement>(null);
  const [reason, setReason] = useState("");
  // Closing the question puts the focus back where it was asked from.
  const wasAsking = useRef(false);
  useEffect(() => {
    if (wasAsking.current && !cancel.asking) button.current?.focus();
    wasAsking.current = cancel.asking;
  }, [cancel.asking]);
  const href = requestHref(item);
  const amount = amountOf(item);
  const { state } = cancel.write;
  const answer =
    state.kind === "IDLE" ||
    state.kind === "SAVED" ||
    state.kind === "PENDING" ? null : (
      <WriteFeedback state={state} onRetry={() => void cancel.write.retry()} />
    );
  const needsReason = cancel.step === "ASK" && item.source === "REQUEST";
  return (
    <ListRow
      leading={<RowIcon icon={KIND_ICON[item.kind]} />}
      title={words.title(item)}
      facts={item.reason || undefined}
      status={<RequestStatus item={item} />}
      {...(amount === null ? {} : { value: baht(amount) })}
      {...(href === null ? {} : { href })}
      {...(cancel.step === null
        ? {}
        : {
            arrow: false as const,
            actions: (
              <IconButton
                ref={button}
                label={t(cancel.step === "KEEP" ? "keepRow" : "cancelRow", {
                  name: words.title(item),
                })}
                aria-expanded={cancel.asking}
                pending={cancel.write.pending}
                disabled={cancel.write.locked}
                onClick={() => {
                  setReason("");
                  if (cancel.asking) cancel.back();
                  else cancel.ask();
                }}
              >
                {cancel.step === "KEEP" ? (
                  <Undo2 aria-hidden="true" />
                ) : (
                  <X aria-hidden="true" />
                )}
              </IconButton>
            ),
          })}
      footer={
        item.note !== undefined ||
        takesCorrection(item) ||
        cancel.asking ||
        answer !== null ? (
          <div className="space-y-2 pb-1 pl-11 text-sm leading-6">
            {item.note !== undefined || takesCorrection(item) ? (
              <div className="flex flex-wrap items-center gap-x-4">
                {item.note === undefined ? null : (
                  <p className="min-w-0 flex-1 basis-48 wrap-anywhere text-text">
                    “{item.note}”
                  </p>
                )}
                {takesCorrection(item) ? (
                  <Button asChild variant="ghost" className="-ml-3 text-link">
                    <Link href={correctHref(item)}>
                      <Pencil aria-hidden="true" />
                      {t("correct")}
                    </Link>
                  </Button>
                ) : null}
              </div>
            ) : null}
            {cancel.asking && cancel.step !== null ? (
              <form
                noValidate
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (
                    !cancel.write.locked &&
                    (!needsReason || reason.trim() !== "")
                  )
                    cancel.send(reason);
                }}
              >
                {needsReason ? (
                  <Input
                    autoFocus
                    aria-label={t("reason")}
                    placeholder={t("reason")}
                    value={reason}
                    maxLength={1000}
                    disabled={cancel.write.locked}
                    className={FIELD_LINE}
                    onChange={(event) => setReason(event.target.value)}
                  />
                ) : null}
                <InlineAsk question={t(`cancelAsk.${cancel.step}`)}>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={cancel.write.pending}
                    onClick={cancel.back}
                  >
                    {t(
                      cancel.step === "KEEP"
                        ? "cancelNo.KEEP"
                        : "cancelNo.rest",
                    )}
                  </Button>
                  <Button
                    type="submit"
                    autoFocus={!needsReason}
                    variant={cancel.step === "KEEP" ? "default" : "destructive"}
                    pending={cancel.write.pending}
                    disabled={
                      cancel.write.locked ||
                      (needsReason && reason.trim() === "")
                    }
                  >
                    {t(`cancelYes.${cancel.step}`)}
                  </Button>
                </InlineAsk>
              </form>
            ) : null}
            {answer}
          </div>
        ) : undefined
      }
    />
  );
}
