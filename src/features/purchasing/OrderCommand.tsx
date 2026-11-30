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
   * reload in this tab. Until it has a definitive answer (recorded, replayed,
   * refused or thrown), the order shows it as unconfirmed, and only that
   * notice resends it exactly, with its stored request ID, arguments and
   * version. The dialog's confirm stays disabled meanwhile: it only ever
   * sends what the dialog shows. The server must protect it durably (a
   * creation identity or an expected version), as a resend may come after
   * its idempotency receipt expires, or a closed tab may lose it.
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
    /** A resend was refused; the original may be recorded. */
    resent?: true;
  }>();
  // A refused resend's fields and code are not the dialog's.
  const own = failure?.resent ? undefined : failure;
  const refusal = useResendRefusal();
  const scope = useMemberScope(testId, order.orderId, scopeKey);
  const operation = useAsyncOperation({
    scope,
    describeError: () => "UNKNOWN",
    navigation: "write",
    storage: "session",
  });
  const stored = useUnansweredRequests(resend && operation.pendingRequests);
  // The open dialog's own send is pending, not unconfirmed.
  const unanswered =
    opened !== null && operation.busy ? undefined : Object.entries(stored)[0];
  const command = <A extends object>(args: A) => ({
    ...args,
    requestId: operation.request(
      JSON.stringify(args),
      resend ? "durable" : "ephemeral",
    ),
  });
  const run = (write: () => Promise<CommandResult>, resent = false) => {
    void operation.run(
      () => settle(operation, write),
      (result) => {
        if (!result.ok) {
          setFailure(resent ? { ...result, resent: true } : result);
          return;
        }
        lastOpened.current = null;
        // A resend sent none of the dialog's entries and completes no dialog.
        if (resent) return;
        // The sent entries are recorded: nothing is left to discard.
        reset?.();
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
    // Never under a new ID: an unreadable store proves nothing.
    if (!operation.resumeRequest(key, id)) return;
    setFailure(undefined);
    run(
      async () =>
        readCommand(
          await resend!({
            ...(JSON.parse(key) as object),
            requestId: id,
          } as never),
        ),
      true,
    );
  };
  /** Send what the dialog shows; never a stored command. */
  const confirm = () => {
    if (opened === null || operation.busy || unanswered !== undefined) return;
    run(async () => {
      const sent = send(opened.version, command, opened.revision);
      return sent instanceof Promise
        ? readCommand(await sent)
        : { ok: false as const, ...sent };
    });
  };
  // Shown on the order, or in the open dialog whose confirm it disables.
  const recovery = (
    <>
      {unanswered !== undefined ? (
        <UnconfirmedNotice
          pending={operation.busy}
          onResend={resendStored}
          testId={`${testId}-unconfirmed`}
        />
      ) : null}
      {failure?.resent ? (
        <Notice
          tone="warning"
          role="alert"
          className="basis-full"
          {...refusal(failure.code)}
          testId={`${testId}-resend-refused`}
        />
      ) : null}
    </>
  );
  return (
    <>
      {opened === null ? recovery : null}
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
        confirmDisabled={unanswered !== undefined}
        error={own ? t(`errors.${own.code}`) : null}
        onConfirm={confirm}
        testId={testId}
      >
        {opened === null ? null : recovery}
        {draft ? <CommandDraft {...draft} /> : null}
        {children?.(own?.field, operation.busy, own?.code)}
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
