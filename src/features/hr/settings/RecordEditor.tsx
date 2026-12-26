"use client";

import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";

import {
  useDialogCompletion,
  useRefusalFields,
  type FieldErrors,
} from "../HrOrgShared";
import { WriteFeedback } from "../HrShared";
import { useHrWrite, type HrWriteState } from "../useHrWrite";

/** What a form tells the Dialog around it. */
export interface RecordSettle {
  readonly onPending: (pending: boolean) => void;
  readonly onSaved: () => void;
}

/** A Back-aware Dialog around the form of one record; it closes once saved. */
export function RecordDialog({
  open,
  onOpenChange,
  title,
  children,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  /** Called while the Dialog is open, so each opening starts afresh. */
  readonly children: (settle: RecordSettle) => ReactNode;
}) {
  const t = useTranslations("Hr.settingsPages");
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
      <DialogContent closeLabel={t("close")} size="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {open ? children({ onPending: setPending, onSaved }) : null}
      </DialogContent>
    </Dialog>
  );
}

/** The write behind such a form: its guard, its refusals and its retry. */
export function useRecordForm({
  target,
  version,
  dirty,
  discard,
  onPending,
  onSaved,
}: RecordSettle & {
  /** Names the record, without its version: a retry must find it again. */
  readonly target: string;
  readonly version: number;
  readonly dirty: boolean;
  readonly discard: () => void;
}) {
  const refusal = useRefusalFields();
  const op = useAsyncOperation({
    scope: target,
    describeError: () => "",
    navigation: "owned",
  });
  const write = useHrWrite(target, undefined, version);
  useLayoutEffect(() => {
    onPending(write.pending);
    return () => onPending(false);
  }, [onPending, write.pending]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const guard = useDraftGuard(
    write.state.kind !== "SAVED" && dirty,
    () => {
      discard();
      setErrors({});
    },
    write.pending,
  );
  // The guard's history entry leaves first; then the Dialog completes.
  const finish = (result: HrWriteState<unknown>) => {
    setErrors(refusal(result));
    if (result.kind === "SAVED") guard.settle(() => op.complete(onSaved));
  };
  return {
    write,
    errors,
    setErrors,
    /** A new change makes the last answer old. */
    touch: () => {
      if (write.state.kind !== "IDLE") write.reset();
    },
    send: (run: (requestId: string) => Promise<unknown>) =>
      void op.run(() => write.submit(run), finish),
    retry: () => void op.run(() => write.retry(), finish),
  };
}

export function RecordActions({
  form: { write, retry },
  disabled = false,
}: {
  readonly form: ReturnType<typeof useRecordForm>;
  readonly disabled?: boolean;
}) {
  const t = useTranslations("Hr.settingsPages");
  const words = useTranslations("Hr.form");
  return (
    <>
      <WriteFeedback state={write.state} onRetry={retry} />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={write.pending}>
            {words("cancel")}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          disabled={write.locked || disabled}
          pending={write.pending}
        >
          {t("save")}
        </Button>
      </DialogFooter>
    </>
  );
}
