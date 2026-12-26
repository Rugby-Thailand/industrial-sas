"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { WriteFeedback } from "../HrShared";
import { InlineAsk } from "../parts/InlineAsk";
import { FIELD_LINE, type MyRequest } from "./look";
import type { useCancel } from "./useCancel";

/** The question before a request is taken back, and what went wrong after. */
export function CancelForm({
  item,
  cancel,
}: {
  readonly item: MyRequest;
  readonly cancel: ReturnType<typeof useCancel>;
}) {
  const t = useTranslations("Hr.requestForm");
  const [reason, setReason] = useState("");
  const { step, write } = cancel;
  /** Whoever approves it again is told why. */
  const needsReason = step === "ASK" && item.source === "REQUEST";
  const missing = needsReason && reason.trim() === "";
  return (
    <>
      {cancel.asking && step !== null ? (
        <form
          noValidate
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!write.locked && !missing) cancel.send(reason);
          }}
        >
          {needsReason ? (
            <Input
              autoFocus
              aria-label={t("reason")}
              placeholder={t("reason")}
              value={reason}
              maxLength={1000}
              disabled={write.locked}
              className={FIELD_LINE}
              onChange={(event) => setReason(event.target.value)}
            />
          ) : null}
          <InlineAsk question={t(`cancelAsk.${step}`)}>
            <Button
              type="button"
              variant="ghost"
              disabled={write.pending}
              onClick={cancel.back}
            >
              {t(step === "KEEP" ? "cancelNo.KEEP" : "cancelNo.rest")}
            </Button>
            <Button
              type="submit"
              autoFocus={!needsReason}
              variant={step === "KEEP" ? "default" : "destructive"}
              pending={write.pending}
              disabled={write.locked || missing}
            >
              {t(`cancelYes.${step}`)}
            </Button>
          </InlineAsk>
        </form>
      ) : null}
      {cancel.failed ? (
        <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
      ) : null}
    </>
  );
}
