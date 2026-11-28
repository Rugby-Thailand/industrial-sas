"use client";

import type { ReactNode, Ref } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  type DialogCompletionHandle,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErrorNotice } from "@/components/ui/Notice";

/**
 * The shell of a confirmation: a title, what will happen, optional review
 * content, an error from the last attempt, and a cancel/confirm pair.
 *
 * Shared rules: while `pending` the dialog cannot be dismissed (Escape, the
 * overlay and Cancel do nothing) and the confirm action shows its pending
 * label. The caller runs the write, keeps its request identity and retry
 * rules, and closes the dialog itself after success; a failure leaves the
 * dialog open with `error` so the reviewed content is not lost.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  error,
  cancelLabel,
  closeLabel,
  confirmLabel,
  pendingLabel,
  confirmIcon,
  tone = "default",
  pending = false,
  confirmDisabled = false,
  onConfirm,
  size = "sm",
  testId,
  onCloseAutoFocus,
  completionRef,
  keepFocusWhilePending = false,
  backRevocationEpoch,
}: {
  readonly open: boolean;
  /** Called with `false` for a dismissal; never while pending. */
  readonly onOpenChange: (open: boolean) => void;
  readonly title: ReactNode;
  readonly description?: ReactNode;
  /** Review content between the description and the actions. */
  readonly children?: ReactNode;
  readonly error?: string | null | undefined;
  readonly cancelLabel: string;
  /** Accessible name of the corner close button; omit to show none. */
  readonly closeLabel?: string;
  readonly confirmLabel: ReactNode;
  readonly pendingLabel: ReactNode;
  readonly confirmIcon?: ReactNode;
  readonly tone?: "default" | "destructive";
  readonly pending?: boolean;
  readonly confirmDisabled?: boolean;
  readonly onConfirm: () => void;
  readonly size?: "sm" | "md";
  readonly testId?: string;
  /** Override focus return when the opener may be gone (e.g. a menu item). */
  readonly onCloseAutoFocus?: (event: Event) => void;
  /** Consume this confirmation's Back entry before a successor (a route) runs. */
  readonly completionRef?: Ref<DialogCompletionHandle>;
  /**
   * While pending, the confirm action stays focusable (aria-disabled, inert)
   * so keyboard focus remains inside the dialog instead of falling to body.
   */
  readonly keepFocusWhilePending?: boolean;
  /** Raising it retires this confirmation's history entries (Back and Forward). */
  readonly backRevocationEpoch?: number;
}) {
  const dismiss = (next: boolean) => {
    if (!next && pending) return;
    onOpenChange(next);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={dismiss}
      backPending={pending}
      {...(completionRef === undefined ? {} : { completionRef })}
      {...(backRevocationEpoch === undefined ? {} : { backRevocationEpoch })}
    >
      <DialogContent
        size={size}
        closeLabel={closeLabel ?? cancelLabel}
        showCloseButton={closeLabel !== undefined && !pending}
        {...(testId === undefined ? {} : { "data-testid": testId })}
        {...(onCloseAutoFocus === undefined ? {} : { onCloseAutoFocus })}
      >
        <DialogHeader className={closeLabel === undefined ? "pr-0" : ""}>
          <DialogTitle>{title}</DialogTitle>
          {description === undefined ? null : (
            <DialogDescription>{description}</DialogDescription>
          )}
        </DialogHeader>
        {children}
        <ErrorNotice message={error ?? null} />
        <DialogFooter className="flex-col">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => dismiss(false)}
          >
            {cancelLabel}
          </Button>
          {pending && keepFocusWhilePending ? (
            <Button
              type="button"
              variant={tone === "destructive" ? "destructive" : "default"}
              aria-disabled="true"
              aria-busy="true"
              onClick={(event) => event.preventDefault()}
              className="aria-disabled:cursor-progress"
            >
              <Spinner aria-hidden="true" />
              {pendingLabel}
            </Button>
          ) : (
            <Button
              type="button"
              variant={tone === "destructive" ? "destructive" : "default"}
              pending={pending}
              pendingLabel={pendingLabel}
              disabled={confirmDisabled}
              onClick={onConfirm}
            >
              {confirmIcon}
              {confirmLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
