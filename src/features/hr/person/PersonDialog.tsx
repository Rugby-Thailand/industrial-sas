"use client";

import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";

import { useDialogCompletion, type FieldErrors } from "../HrOrgShared";
import { WriteFeedback } from "../HrShared";
import { useHrWrite, type HrWriteState } from "../useHrWrite";

/** What a form inside PersonDialog tells it. */
export interface DialogForm {
  readonly onPending: (pending: boolean) => void;
  readonly onSaved: () => void;
}

/**
 * The one Dialog a part of the person page opens. It owns its history entry:
 * Back or Cancel asks before typed changes are dropped, a pending save blocks
 * leaving, and a save uses up the entry before the Dialog closes.
 */
export function PersonDialog({
  open,
  title,
  description,
  onOpenChange,
  children,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly description?: string;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: (form: DialogForm) => ReactNode;
}) {
  const t = useTranslations("Hr.employeeProfile");
  const dialog = useRef<DialogCompletionHandle>(null);
  const [pending, setPending] = useState(false);
  const onSaved = useDialogCompletion(pending, dialog, () =>
    onOpenChange(false),
  );
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      backPending={pending}
      completionRef={dialog}
    >
      <DialogContent closeLabel={t("close")} size="lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description === undefined ? null : (
            <DialogDescription>{description}</DialogDescription>
          )}
        </DialogHeader>
        {open ? children({ onPending: setPending, onSaved }) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Shared write plumbing for the Dialog forms. */
export function useDialogForm<Draft>(
  intent: string,
  initial: Draft,
  onPending: (pending: boolean) => void,
  revision: number,
  /** Files not sent yet: leaving asks first, as for typed changes. */
  unsent = false,
) {
  // The intent is version-free so a COMMITTED write that advances the
  // version stays recoverable after reload; the opened revision is captured
  // with the request record and the pinned command instead.
  const write = useHrWrite(intent, undefined, revision);
  useLayoutEffect(() => {
    onPending(write.pending);
    return () => onPending(false);
  }, [onPending, write.pending]);
  const [baseline] = useState(initial);
  const [draft, setDraft] = useState(baseline);
  const [errors, setErrors] = useState<FieldErrors>({});
  const dirty = unsent || JSON.stringify(draft) !== JSON.stringify(baseline);
  const guard = useDraftGuard(
    write.state.kind !== "SAVED" && dirty,
    () => {
      setDraft(baseline);
      setErrors({});
    },
    write.pending,
  );
  return { write, baseline, draft, setDraft, errors, setErrors, guard };
}

/**
 * Cancel is the Dialog's own close: it asks before discarding typed changes
 * and is blocked while a save is pending.
 */
export function FormActions({
  locked,
  pending,
  state,
  onRetry,
  submitLabel,
  cancelLabel,
}: {
  readonly locked: boolean;
  readonly pending: boolean;
  readonly state: HrWriteState<unknown>;
  readonly onRetry: () => void;
  readonly submitLabel?: string;
  /** Where “Cancel” could be read as the action itself. */
  readonly cancelLabel?: string;
}) {
  const t = useTranslations("Hr.employeeProfile");
  const form = useTranslations("Hr.form");
  return (
    <>
      <WriteFeedback state={state} onRetry={onRetry} />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            {cancelLabel ?? form("cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" disabled={locked}>
          {pending ? form("submitting") : (submitLabel ?? t("save"))}
        </Button>
      </DialogFooter>
    </>
  );
}

export function TextField({
  id,
  name,
  label,
  value,
  error,
  hint,
  onChange,
  type = "text",
  required = false,
  autoFocus = false,
  min,
  max,
  maxLength,
  inputMode,
}: {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly value: string;
  readonly error?: string | undefined;
  readonly hint?: string;
  readonly onChange: (value: string) => void;
  readonly type?: "text" | "date" | "email" | "tel";
  readonly required?: boolean;
  /** Only for a field somebody just asked to change. */
  readonly autoFocus?: boolean;
  readonly min?: string;
  readonly max?: string;
  readonly maxLength?: number;
  readonly inputMode?: "numeric" | "tel" | "email";
}) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);
  return (
    <FormField
      id={`${id}-${name}`}
      label={label}
      error={error}
      required={required}
      {...(hint === undefined ? {} : { hint })}
    >
      {(field) => (
        <Input
          {...field}
          ref={input}
          type={type}
          value={value}
          autoComplete="off"
          {...(min === undefined ? {} : { min })}
          {...(max === undefined ? {} : { max })}
          {...(maxLength === undefined ? {} : { maxLength })}
          {...(inputMode === undefined ? {} : { inputMode })}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </FormField>
  );
}
