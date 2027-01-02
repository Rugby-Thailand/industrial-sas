"use client";

import { CircleCheck, CircleDashed, Unlink } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";

import { useAppEnvironment } from "@/components/providers/EnvironmentProvider";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CopyButton } from "@/components/ui/CopyButton";
import { Disclosure } from "@/components/ui/Disclosure";
import { SectionCard } from "@/components/ui/SectionCard";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { useMutation } from "@/lib/convex/react";
import { useTimes } from "../chatWords";
import { lineWrites, resolveLineWebhookUrl, type Account } from "../lineApi";
import { useChatCommand } from "../useChatCommand";
import { KeysForm } from "./KeysForm";
import { TestMessage } from "./TestMessage";

const TONE = {
  setup: "warning",
  active: "success",
  disconnected: "muted",
} as const satisfies Record<Account["state"], BadgeTone>;

/**
 * Three steps make an account ready: its keys, its webhook and one message.
 * Each says when it was done. Once it is ready only the facts are left.
 */
export function AccountSection({
  account,
  mayReadChats,
}: {
  readonly account: Account | null;
  /** The test goes to a chat, which somebody has to see to choose it. */
  readonly mayReadChats: boolean;
}) {
  const t = useTranslations("CustomerLine.settings");
  const off = account === null || account.state === "disconnected";
  return (
    <SectionCard
      title={account?.name ?? t("keysTitle")}
      meta={
        account === null ? undefined : (
          <span className="flex flex-wrap items-center gap-2">
            {off ? null : (
              <span className="text-xs text-muted">{account.basicId}</span>
            )}
            <StatusBadge
              tone={TONE[account.state]}
              label={t(`state.${account.state}`)}
            />
          </span>
        )
      }
      // Its question is still closing when the account is off already.
      actions={account === null ? undefined : <Disconnect account={account} />}
    >
      {off ? (
        <KeysForm />
      ) : (
        <Ready account={account} mayReadChats={mayReadChats} />
      )}
    </SectionCard>
  );
}

function Ready({
  account,
  mayReadChats,
}: {
  readonly account: Account;
  readonly mayReadChats: boolean;
}) {
  const t = useTranslations("CustomerLine.settings");
  const times = useTimes();
  return (
    <>
      <ol className="grid gap-3">
        <Step
          title={t("steps.keys")}
          done={times.full(account.identityVerifiedAt)}
        />
        <Step
          title={t("steps.webhook")}
          done={
            account.webhookVerifiedAt === undefined
              ? undefined
              : times.full(account.webhookVerifiedAt)
          }
        >
          <Webhook
            path={account.webhookPath}
            hint={account.webhookVerifiedAt === undefined}
          />
        </Step>
        <Step
          title={t("steps.test")}
          done={
            account.testSentAt === undefined
              ? undefined
              : times.full(account.testSentAt)
          }
        >
          {account.state === "setup" ? (
            <TestMessage account={account} mayReadChats={mayReadChats} />
          ) : null}
        </Step>
      </ol>
      <ChangeKeys />
    </>
  );
}

function Step({
  title,
  done,
  children,
}: {
  readonly title: string;
  readonly done: string | undefined;
  readonly children?: ReactNode;
}) {
  const t = useTranslations("CustomerLine.settings.steps");
  const Icon = done === undefined ? CircleDashed : CircleCheck;
  return (
    <li className="flex gap-2.5 text-sm">
      <Icon
        aria-hidden="true"
        className={
          done === undefined
            ? "mt-0.5 size-4 shrink-0 text-muted"
            : "mt-0.5 size-4 shrink-0 text-success"
        }
      />
      <div className="grid min-w-0 flex-1 gap-2">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="font-medium text-text">{title}</span>
          <span className="text-xs text-muted">{done ?? t("open")}</span>
        </p>
        {children}
      </div>
    </li>
  );
}

function Webhook({
  path,
  hint,
}: {
  readonly path: string;
  /** What to do with it, until it was done. */
  readonly hint: boolean;
}) {
  const t = useTranslations("CustomerLine.settings");
  const { convexUrl } = useAppEnvironment();
  const source = useRef<HTMLElement>(null);
  const url = resolveLineWebhookUrl(path, { convexUrl });
  return (
    <>
      {hint ? <p className="text-muted">{t("webhookHint")}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <code
          ref={source}
          data-testid="line-webhook-url"
          className="min-w-0 flex-[1_1_14rem] rounded-md border border-border bg-raised px-2.5 py-1.5 font-mono text-xs wrap-anywhere text-text"
        >
          {url}
        </code>
        <CopyButton
          text={url}
          label={t("copy")}
          source={source}
          variant="outline"
        />
      </div>
    </>
  );
}

function ChangeKeys() {
  const t = useTranslations("CustomerLine.settings");
  const [open, setOpen] = useState(false);
  return (
    // What was typed stays while it is folded, so leaving still asks about it.
    <Disclosure
      label={t("keysChange")}
      open={open}
      onToggle={setOpen}
      keepMounted
    >
      <KeysForm
        again
        onRefused={() => setOpen(true)}
        onDone={() => setOpen(false)}
      />
    </Disclosure>
  );
}

function Disconnect({ account }: { readonly account: Account }) {
  const t = useTranslations("CustomerLine");
  const disconnect = useMutation(lineWrites.disconnect);
  const command = useChatCommand("disconnect");
  const [open, setOpen] = useState(false);
  return (
    <>
      {account.state === "disconnected" ? null : (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            command.clearError();
            setOpen(true);
          }}
        >
          <Unlink aria-hidden="true" />
          {t("settings.disconnect")}
        </Button>
      )}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        tone="destructive"
        title={t("settings.disconnectTitle", { name: account.name })}
        description={t("settings.disconnectBody")}
        error={command.error || null}
        cancelLabel={t("cancel")}
        confirmLabel={t("settings.disconnect")}
        pendingLabel={t("settings.disconnecting")}
        pending={command.busy}
        onConfirm={() =>
          void command.run(
            () => disconnect({ connectionId: account._id }),
            () => command.complete(() => setOpen(false)),
          )
        }
      />
    </>
  );
}
