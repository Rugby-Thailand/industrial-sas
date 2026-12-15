"use client";

import { useAction, useMutation } from "convex/react";
import { Copy, Trash2, Unlink } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useAppEnvironment } from "@/components/providers/EnvironmentProvider";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { Button } from "@/components/ui/button";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { resolveLineWebhookUrl } from "@/features/customerLine";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import {
  staffLineRefs,
  type StaffLineConnection as Connection,
  type StaffLineReplies,
} from "@/lib/convex/staffLineApi";

import { replyMonth } from "../../../convex/model/chat/retention";

import { adminErrorKey, valueOf } from "./staffLineShared";

function useAdminOperation(scope: string) {
  const t = useTranslations("StaffLine");
  return useAsyncOperation({
    scope,
    describeError: (code) => t(`errors.${adminErrorKey(code)}`),
    navigation: "write",
  });
}

export function StaffLineConnection({
  connection,
  replies = null,
  canManage,
}: {
  readonly connection: Connection | null;
  readonly replies?: StaffLineReplies;
  readonly canManage: boolean;
}) {
  const t = useTranslations("StaffLine.connection");
  if (connection === null && !canManage)
    return <EmptyState title={t("noneTitle")} body={t("noneBody")} />;
  return (
    <div className="space-y-4">
      {connection ? (
        <ConnectionPanel
          connection={connection}
          replies={replies}
          canManage={canManage}
        />
      ) : null}
      {canManage ? <CredentialsForm connection={connection} /> : null}
    </div>
  );
}

function ConnectionPanel({
  connection,
  replies,
  canManage,
}: {
  readonly connection: Connection;
  readonly replies: StaffLineReplies;
  readonly canManage: boolean;
}) {
  const t = useTranslations("StaffLine.connection");
  const common = useTranslations("StaffLine");
  const environment = useAppEnvironment();
  const setEnabled = useMutation(staffLineRefs.setEnabled);
  const disconnect = useMutation(staffLineRefs.disconnect);
  const remove = useAction(staffLineRefs.remove);
  const toggle = useAdminOperation("staff-line-enabled");
  const disconnecting = useAdminOperation("staff-line-disconnect");
  const removing = useAdminOperation("staff-line-remove");
  const [dialog, setDialog] = useState<"disconnect" | "remove" | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const webhookRef = useRef<HTMLElement>(null);
  const active = connection.state === "active";
  const webhookUrl = resolveLineWebhookUrl(connection.webhookPath, {
    convexUrl: environment.convexUrl,
  });

  async function copyWebhook() {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopyStatus(t("copied"));
    } catch {
      const node = webhookRef.current;
      const selection = window.getSelection();
      if (node && selection) {
        const range = document.createRange();
        range.selectNodeContents(node);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setCopyStatus(t("copyFallback"));
    }
  }

  const confirm = (
    operation: ReturnType<typeof useAdminOperation>,
    write: () => Promise<unknown>,
  ) =>
    void operation.run(write, () => operation.complete(() => setDialog(null)));

  return (
    <Panel as="section" className="space-y-4" data-testid="staff-line-account">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg leading-7 font-semibold text-text">
              {connection.name}
            </h2>
            <StatusBadge
              tone={
                !active ? "muted" : connection.enabled ? "success" : "neutral"
              }
              label={t(
                !active
                  ? "disconnected"
                  : connection.enabled
                    ? "active"
                    : "activeOff",
              )}
            />
          </div>
          <p className="font-mono text-sm text-muted">{connection.basicId}</p>
        </div>
        {canManage ? (
          <div className="flex flex-wrap gap-2">
            {active ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialog("disconnect")}
              >
                <Unlink aria-hidden="true" className="size-4" />
                {t("disconnect")}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialog("remove")}
            >
              <Trash2 aria-hidden="true" className="size-4" />
              {t("remove")}
            </Button>
          </div>
        ) : null}
      </div>

      {active ? (
        <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
          <div className="space-y-1">
            <p className="text-sm font-medium text-text">{t("enabled")}</p>
            <p className="text-xs text-muted">{t("enabledHint")}</p>
            <ErrorNotice message={toggle.error || null} />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted" aria-hidden="true">
              {t(connection.enabled ? "enabledOn" : "enabledOff")}
            </span>
            <AnimatedToggle
              checked={connection.enabled}
              label={t("enabled")}
              disabled={!canManage || toggle.busy}
              onChange={(enabled) =>
                void toggle.run(async () =>
                  valueOf(await setEnabled({ enabled })),
                )
              }
            />
          </div>
        </div>
      ) : null}

      <RepliesThisMonth replies={replies} />

      {/* The keys are gone after a disconnect, so the URL has nothing to serve. */}
      {active ? (
        <div className="space-y-1.5 border-t border-border pt-4">
          <p className="text-xs font-medium text-muted">{t("webhookUrl")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <code
              ref={webhookRef}
              data-testid="staff-line-webhook-url"
              className="min-w-0 flex-1 rounded-md border border-border bg-raised px-3 py-2 font-mono text-xs wrap-anywhere text-text"
            >
              {webhookUrl}
            </code>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void copyWebhook()}
            >
              <Copy aria-hidden="true" className="size-4" />
              {t("copy")}
            </Button>
          </div>
          <p className="text-xs text-muted">{t("webhookHint")}</p>
          <p role="status" className="text-xs text-muted">
            {copyStatus}
          </p>
        </div>
      ) : null}

      <ConfirmDialog
        open={dialog === "disconnect"}
        onOpenChange={(open) => setDialog(open ? "disconnect" : null)}
        title={t("disconnectTitle", { name: connection.name })}
        description={t("disconnectBody")}
        error={disconnecting.error || null}
        cancelLabel={common("cancel")}
        confirmLabel={t("disconnect")}
        pendingLabel={t("disconnecting")}
        tone="destructive"
        pending={disconnecting.busy}
        onConfirm={() =>
          confirm(disconnecting, async () => valueOf(await disconnect({})))
        }
        testId="staff-line-disconnect-dialog"
      />
      <ConfirmDialog
        open={dialog === "remove"}
        onOpenChange={(open) => setDialog(open ? "remove" : null)}
        title={t("removeTitle", { name: connection.name })}
        description={t("removeBody")}
        error={removing.error || null}
        cancelLabel={common("cancel")}
        confirmLabel={t("remove")}
        pendingLabel={t("removing")}
        tone="destructive"
        pending={removing.busy}
        onConfirm={() =>
          confirm(removing, async () => valueOf(await remove({})))
        }
        testId="staff-line-remove-dialog"
      />
    </Panel>
  );
}

/** Replies LINE accepted this Bangkok month (7.6); counts only, no text. */
function RepliesThisMonth({ replies }: { readonly replies: StaffLineReplies }) {
  const t = useTranslations("StaffLine.connection");
  const format = useFormatter();
  const [month] = useState(() => replyMonth(Date.now()));
  const count = replies?.month === month ? replies.count : 0;
  return (
    <div
      className="flex items-start justify-between gap-4 border-t border-border pt-4"
      data-testid="staff-line-replies"
    >
      <div className="space-y-1">
        <p className="text-sm font-medium text-text">{t("repliesThisMonth")}</p>
        <p className="text-xs text-muted">{t("repliesHint")}</p>
      </div>
      <p className="text-lg leading-7 font-semibold text-text tabular-nums">
        {format.number(count)}
      </p>
    </div>
  );
}

function CredentialsForm({
  connection,
}: {
  readonly connection: Connection | null;
}) {
  const t = useTranslations("StaffLine.connection");
  const common = useTranslations("StaffLine");
  const secretId = useId();
  const tokenId = useId();
  const connect = useAction(staffLineRefs.connect);
  const operation = useAdminOperation("staff-line-connect");
  const [channelSecret, setChannelSecret] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [confirmEndLinks, setConfirmEndLinks] = useState(false);

  const clear = () => {
    setChannelSecret("");
    setAccessToken("");
    setError(null);
  };
  useNavigationDraft({
    dirty: channelSecret.trim() !== "" || accessToken.trim() !== "",
    pending: operation.busy,
    discard: clear,
  });

  async function send(endLinks: boolean) {
    setStatus("");
    await operation.run(
      async () => {
        try {
          return valueOf(
            await connect({
              channelSecret: channelSecret.trim(),
              accessToken: accessToken.trim(),
              ...(endLinks ? { confirmEndLinks: true } : {}),
            }),
          );
        } catch (failure) {
          // A different bot: ask before every link ends, keeping the keys.
          const data = (failure as { data?: { code?: unknown } }).data;
          if (data?.code === "CONFIRM_END_LINKS") return "CONFIRM" as const;
          throw failure;
        }
      },
      (result) => {
        if (result === "CONFIRM") {
          setConfirmEndLinks(true);
          return;
        }
        const finish = () => {
          clear();
          setConfirmEndLinks(false);
          setStatus(t("connected"));
        };
        finish();
      },
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (operation.busy) return;
    if (!channelSecret.trim() || !accessToken.trim()) {
      setError(t("credentialsRequired"));
      return;
    }
    setError(null);
    void send(false);
  }

  const update = (set: (value: string) => void) => (value: string) => {
    set(value);
    setError(null);
    setStatus("");
    setConfirmEndLinks(false);
  };

  const form = (
    <form
      onSubmit={submit}
      className="space-y-4"
      data-testid="staff-line-connect-form"
    >
      <Notice
        tone="neutral"
        layout="inline"
        title={t("separateAccount")}
        testId="staff-line-separate-account"
      />
      {(
        [
          [secretId, "channelSecret", channelSecret, setChannelSecret],
          [tokenId, "accessToken", accessToken, setAccessToken],
        ] as const
      ).map(([id, key, value, set]) => (
        <FormField
          key={key}
          id={id}
          label={t(key)}
          hint={t(`${key}Hint`)}
          required
        >
          {(props) => (
            <Input
              {...props}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={value}
              disabled={operation.busy}
              onChange={(event) => update(set)(event.target.value)}
            />
          )}
        </FormField>
      ))}
      <ErrorNotice message={error ?? (operation.error || null)} />
      {confirmEndLinks ? (
        // Inline, not a dialog: the keys stay in this form until answered.
        <Notice
          tone="warning"
          role="alert"
          title={t("endLinksTitle")}
          body={t("endLinksBody")}
          testId="staff-line-end-links"
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="destructive"
                pending={operation.busy}
                pendingLabel={t("connecting")}
                onClick={() => void send(true)}
              >
                {t("endLinksConfirm")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={operation.busy}
                onClick={() => setConfirmEndLinks(false)}
              >
                {common("cancel")}
              </Button>
            </div>
          }
        />
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            pending={operation.busy}
            pendingLabel={t("connecting")}
          >
            {t("connect")}
          </Button>
          <span role="status" className="text-xs text-muted">
            {status}
          </span>
        </div>
      )}
    </form>
  );

  if (connection?.state === "active")
    return (
      <CollapsibleSection
        label={t("replaceTitle")}
        testId="staff-line-replace-keys"
      >
        <p className="mb-4 text-sm text-muted">{t("replaceDescription")}</p>
        {form}
      </CollapsibleSection>
    );
  return (
    <Panel as="section" className="space-y-4">
      <SectionHeader
        title={t(connection ? "reconnectTitle" : "connectTitle")}
        description={t("connectDescription")}
      />
      {form}
    </Panel>
  );
}
