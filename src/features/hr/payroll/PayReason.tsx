"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";

import type { RunWork } from "./useRunWork";

/** The server's own limit for a reason about pay. */
const MAX = 300;
const MIN = 3;

/**
 * Why, before a run or a payment is taken back. The words are kept with the
 * run and in its history, so the field asks for no amount.
 */
export function PayReason({
  label,
  action,
  work,
  confirm,
  onSend,
  onCancel,
}: {
  readonly label: string;
  readonly action: string;
  readonly work: RunWork;
  /** Something the reader has to state before it goes on. */
  readonly confirm?: { readonly label: string; readonly missing: string };
  /** Answers whether it was written; the text stays when it was not. */
  readonly onSend: (reason: string) => Promise<boolean>;
  readonly onCancel: () => void;
}) {
  const t = useTranslations("Hr.payRun.reason");
  const id = useId();
  const [text, setText] = useState("");
  const [missing, setMissing] = useState(false);
  const [stated, setStated] = useState(false);
  const [unstated, setUnstated] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useDraftGuard(text.trim() !== "", () => setText(""));
  // The field replaces the button that asked for it.
  useEffect(() => field.current?.focus(), []);
  const send = async () => {
    const reason = text.trim();
    if (reason.length < MIN) {
      setMissing(true);
      field.current?.focus();
      return;
    }
    if (confirm !== undefined && !stated) {
      setUnstated(true);
      return;
    }
    // The page stays, and so do the amounts on it.
    if (await onSend(reason)) onCancel();
  };
  return (
    <form
      noValidate
      className="space-y-2 border-y border-border py-3"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      data-testid="hr-pay-reason"
    >
      <FormField
        id={id}
        label={label}
        required
        hint={t("noAmounts")}
        {...(missing ? { error: t("needed") } : {})}
      >
        {(props) => (
          <Input
            {...props}
            ref={field}
            value={text}
            maxLength={MAX}
            disabled={work.locked}
            autoComplete="off"
            onChange={(event) => {
              setText(event.target.value);
              setMissing(false);
            }}
          />
        )}
      </FormField>
      {confirm === undefined ? null : (
        <div className="space-y-1">
          <CheckboxField
            label={confirm.label}
            checked={stated}
            disabled={work.locked}
            onChange={(event) => {
              setStated(event.target.checked);
              setUnstated(false);
            }}
          />
          {unstated ? (
            <p role="alert" className="text-sm leading-6 text-danger">
              {confirm.missing}
            </p>
          ) : null}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={work.pending}
          onClick={onCancel}
        >
          {t("cancel")}
        </Button>
        <Button type="submit" pending={work.pending} disabled={work.locked}>
          {action}
        </Button>
      </div>
    </form>
  );
}
