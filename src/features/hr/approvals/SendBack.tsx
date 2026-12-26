"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";

import type { Answer } from "./items";

/** The server's shortest reason, so none is sent only to come back. */
const MIN_REASON = 3;
const MAX_REASON = 300;

/** Why not: one line, and one button for each way to say no. */
export function SendBack({
  label,
  answers,
  say,
  reason,
  disabled,
  onReason,
  onAnswer,
  onClose,
}: {
  /** Names the form, with the row it is about. */
  readonly label: string;
  readonly answers: readonly Exclude<Answer, "YES">[];
  readonly say: (answer: Answer) => string;
  readonly reason: string;
  readonly disabled: boolean;
  readonly onReason: (reason: string) => void;
  readonly onAnswer: (answer: Answer) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations("Hr.approvals");
  const form = useTranslations("Hr.form");
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => field.current?.focus(), []);
  const ready = reason.trim().length >= MIN_REASON;
  const send = (answer: Answer) => {
    if (disabled) return;
    if (ready) return onAnswer(answer);
    setMissing(true);
    field.current?.focus();
  };
  return (
    <form
      noValidate
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault();
        // Enter takes the milder way to say no, which comes first.
        send(answers[0]!);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || disabled) return;
        event.stopPropagation();
        onClose();
      }}
      className="space-y-2"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
        <Input
          ref={field}
          aria-label={t("reason")}
          aria-required="true"
          aria-invalid={(missing && !ready) || undefined}
          aria-describedby={missing && !ready ? `${id}-missing` : undefined}
          placeholder={t("reasonHint")}
          value={reason}
          maxLength={MAX_REASON}
          disabled={disabled}
          onChange={(event) => onReason(event.target.value)}
          className="min-h-9 flex-[1_1_12rem] rounded-none border-0 border-b bg-transparent px-1 py-1"
        />
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {answers.map((answer) => (
            <Button
              key={answer}
              type="button"
              variant={
                answer === "REJECT" && answers.length > 1
                  ? "destructive"
                  : "default"
              }
              aria-disabled={!ready || disabled || undefined}
              onClick={() => send(answer)}
            >
              {say(answer)}
            </Button>
          ))}
          <IconButton
            label={form("cancel")}
            disabled={disabled}
            onClick={onClose}
          >
            <X />
          </IconButton>
        </div>
      </div>
      {missing && !ready ? (
        <p id={`${id}-missing`} role="alert" className="text-sm text-danger">
          {form("reasonRequired")}
        </p>
      ) : null}
    </form>
  );
}
