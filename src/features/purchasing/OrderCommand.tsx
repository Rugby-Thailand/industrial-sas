"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/Notice";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useMemberScope } from "./PurchasingGate";
import { readCommand, type CommandResult } from "./purchaseDraft";
import {
  settle,
  UnconfirmedNotice,
  useResendRefusal,
  useUnansweredRequests,
} from "./UnconfirmedCommand";

/** The order record a command checks: its revision and write version. */
export interface CommandTarget {
  readonly orderId: string;
  readonly revision: number;
  readonly commandVersion?: number;
}

/**
 * One confirmed order command on the revision it was opened for. A changed
 * order is refused by the server as a stale revision; success consumes the
 * dialog's entry once the write settles. Receipt commands target the issued
 * revision and send the receiving balance version they opened with.
 */
export function OrderCommand({
  order,
  scopeKey,
  trigger,
  available,
  title,
  description,
  confirmLabel,
  tone = "default",
  testId,
  send,
  resend,
  reset,
  draft,
  children,
}: {
  readonly order: CommandTarget;
  /** Distinguishes several commands of one kind on the same order. */
  readonly scopeKey?: string;
  readonly trigger: {
    readonly label: string;
    readonly outline?: boolean;
    readonly ariaLabel?: string;
  };
  readonly available: boolean;
  readonly title: (revision: number) => string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly tone?: "default" | "destructive";
  readonly testId: string;
  /**
   * Run the write for the version the dialog was opened with (and its
   * revision), or refuse locally. `command` adds the request ID to the
   * arguments.
   */
  readonly send: (
    version: number,
    command: <A extends object>(args: A) => A & { readonly requestId: string },
    revision: number,
  ) => Promise<unknown> | { readonly code: string; readonly field?: string };
  /**
   * The write itself, for a command whose unanswered request must survive a
   * remount. Until it has a definitive answer (recorded, replayed, refused or
   * thrown), the order shows it as unconfirmed and offers only to resend it
   * exactly, with its stored request ID, arguments and version, instead of a
   * new command built from balances that may already include it. The server
   * must protect it durably (a creation identity or an expected version), as
   * a resend may come after its idempotency receipt expires.
   */
  readonly resend?: (args: never) => Promise<unknown>;
  readonly reset?: () => void;
  readonly draft?: { readonly dirty: boolean; readonly discard: () => void };
  readonly children?: (
    failedField: string | undefined,
    pending: boolean,
    failedCode: string | undefined,
  ) => ReactNode;
}) {
  const t = useTranslations("Purchasing");
  const dialog = useRef<DialogCompletionHandle>(null);
  const [opened, setOpened] = useState<{
    revision: number;
    version: number;
  } | null>(null);
  const lastOpened = useRef(opened);
  const version = order.commandVersion ?? order.revision;
  const [epoch, setEpoch] = useState(0);
  const [failure, setFailure] = useState<{
    code: string;
    field?: string;
    /** A resend from the order was refused; the original may be recorded. */
    resent?: true;
  }>();
  const refusal = useResendRefusal();
  const scope = useMemberScope(testId, order.orderId, scopeKey);
  const operation = useAsyncOperation({
    scope,
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  const [stored, refreshStored] = useUnansweredRequests(
    resend && operation.pendingRequests,
  );
  const unanswered = Object.entries(stored)[0];
  const command = <A extends object>(args: A) => ({
    ...args,
    requestId: operation.request(
      JSON.stringify(args),
      resend ? "durable" : "ephemeral",
    ),
  });
  const run = (write: () => Promise<CommandResult>) => {
    // Captured now: a resend from the page completes no dialog.
    const dialogOpen = opened !== null;
    void operation.run(
      () => settle(operation, write),
      (result) => {
        if (!result.ok) {
          setFailure(dialogOpen ? result : { ...result, resent: true });
          return;
        }
        lastOpened.current = null;
        // The sent entries are recorded: nothing is left to discard.
        reset?.();
        if (!dialogOpen) return;
        operation.complete(() =>
          dialog.current?.complete(() => {
            setOpened(null);
            setEpoch((value) => value + 1);
          }),
        );
      },
    );
  };
  /** Resend the stored command as it was sent, under its stored ID. */
  const resendStored = () => {
    if (operation.busy || unanswered === undefined) return;
    const [key, id] = unanswered;
    // Never under a new ID: another tab may have answered and retired it.
    if (!operation.resumeRequest(key, id)) return refreshStored();
    setFailure(undefined);
    run(async () =>
      readCommand(
        await resend!({
          ...(JSON.parse(key) as object),
          requestId: id,
        } as never),
      ),
    );
  };
  const confirm = () => {
    if (opened === null || operation.busy) return;
    // A command that got no answer is resent, never replaced.
    if (unanswered !== undefined) return resendStored();
    run(async () => {
      const sent = send(opened.version, command, opened.revision);
      return sent instanceof Promise
        ? readCommand(await sent)
        : { ok: false as const, ...sent };
    });
  };
  return (
    <>
      {opened === null && unanswered !== undefined ? (
        <UnconfirmedNotice
          pending={operation.busy}
          onResend={resendStored}
          testId={`${testId}-unconfirmed`}
        />
      ) : null}
      {opened === null && failure?.resent ? (
        <Notice
          tone="warning"
          role="alert"
          className="basis-full"
          {...refusal(failure.code)}
          testId={`${testId}-resend-refused`}
        />
      ) : null}
      <Button
        type="button"
        hidden={!available || unanswered !== undefined}
        aria-label={trigger.ariaLabel}
        variant={
          tone === "destructive"
            ? "destructive"
            : trigger.outline
              ? "outline"
              : "default"
        }
        onClick={() => {
          setFailure(undefined);
          reset?.();
          const next = { revision: order.revision, version };
          lastOpened.current = next;
          setOpened(next);
        }}
      >
        {trigger.label}
      </Button>
      <ConfirmDialog
        open={opened !== null}
        completionRef={dialog}
        backRevocationEpoch={epoch}
        onOpenChange={(next) => {
          if (!next) setOpened(null);
          else if (lastOpened.current?.version === version)
            setOpened(lastOpened.current);
          else setEpoch((value) => value + 1);
        }}
        size={children ? "md" : "sm"}
        title={title(opened?.revision ?? order.revision)}
        description={description}
        cancelLabel={t("cancel")}
        confirmLabel={confirmLabel}
        pendingLabel={t("recording")}
        tone={tone}
        pending={operation.busy}
        error={failure ? t(`errors.${failure.code}`) : null}
        onConfirm={confirm}
        testId={testId}
      >
        {draft ? <CommandDraft {...draft} /> : null}
        {children?.(
          failure?.field,
          // An unanswered command is resent as sent: its form is locked.
          operation.busy || unanswered !== undefined,
          failure?.code,
        )}
      </ConfirmDialog>
    </>
  );
}

/** Register the dialog's own entries against its foreground scope. */
function CommandDraft({
  dirty,
  discard,
}: {
  readonly dirty: boolean;
  readonly discard: () => void;
}) {
  useNavigationDraft({ dirty, pending: false, discard });
  return null;
}
