"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useMemberScope } from "./PurchasingGate";
import { readCommand } from "./purchaseDraft";

/** A command's arguments apart from the version it was sent on. */
function sameEntries(args: object | string): string | undefined {
  try {
    const { expectedVersion: _, ...entries } = (
      typeof args === "string" ? JSON.parse(args) : args
    ) as Record<string, unknown>;
    return JSON.stringify(entries);
  } catch {
    return undefined;
  }
}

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
  reset,
  draft,
  durableRequest = false,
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
  readonly reset?: () => void;
  readonly draft?: { readonly dirty: boolean; readonly discard: () => void };
  /**
   * Keep an unanswered command across a remount, so sending the same
   * entries again replays it, with its request ID and the version it was
   * sent on, instead of recording them twice.
   */
  readonly durableRequest?: boolean;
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
  const [failure, setFailure] = useState<{ code: string; field?: string }>();
  const scope = useMemberScope(testId, order.orderId, scopeKey);
  const operation = useAsyncOperation({
    scope,
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  const command = <A extends object>(args: A) => {
    if (!durableRequest)
      return {
        ...args,
        requestId: operation.request(JSON.stringify(args), "ephemeral"),
      };
    // An unanswered command with these entries, perhaps confirmed on an
    // older version before a reload, is resent exactly as it was sent.
    const entries = sameEntries(args);
    const key =
      operation.findRequest((stored) => sameEntries(stored) === entries) ??
      JSON.stringify(args);
    return {
      ...(JSON.parse(key) as A),
      requestId: operation.request(key, "durable"),
    };
  };
  const confirm = () => {
    if (opened === null || operation.busy) return;
    void operation.run(
      async () => {
        const sent = send(opened.version, command, opened.revision);
        return sent instanceof Promise
          ? readCommand(await sent)
          : { ok: false as const, ...sent };
      },
      (result) => {
        operation.clearRequests();
        if (!result.ok) {
          setFailure(result);
          return;
        }
        lastOpened.current = null;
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
  return (
    <>
      <Button
        type="button"
        hidden={!available}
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
        error={
          failure
            ? t(`errors.${failure.code}`)
            : operation.error
              ? t("errors.UNKNOWN")
              : null
        }
        onConfirm={confirm}
        testId={testId}
      >
        {draft ? <CommandDraft {...draft} /> : null}
        {children?.(failure?.field, operation.busy, failure?.code)}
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
