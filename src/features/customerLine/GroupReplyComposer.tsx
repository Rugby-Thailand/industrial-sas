"use client";

import { Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { Textarea } from "@/components/ui/textarea";
import type { LineQuestion } from "./lineApi";
import type { ReplyReview } from "./useGroupReply";

export function GroupReplyComposer({
  question,
  draft,
  busy,
  error,
  textareaRef,
  onDraftChange,
  onSend,
}: {
  readonly question: LineQuestion;
  readonly draft: string;
  readonly busy: boolean;
  readonly error: string | null;
  readonly textareaRef: Ref<HTMLTextAreaElement>;
  readonly onDraftChange: (text: string) => void;
  readonly onSend: () => void;
}) {
  const t = useTranslations("CustomerLine");
  const replyFieldId = useId();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSend();
      }}
      className="space-y-3 border-t border-border pt-4"
      data-testid="line-reply-composer"
    >
      <div className="space-y-1">
        <h3 className="text-sm font-semibold text-text">
          {t("composerTitle")}
        </h3>
        <p className="text-xs text-muted" data-testid="line-replying-to">
          {t("replyingTo", { sender: question.senderLabel })}
        </p>
        <blockquote
          className="mr-auto line-clamp-2 max-w-[90%] rounded-2xl rounded-tl-sm bg-raised px-3 py-2 text-sm wrap-anywhere text-text"
          data-testid="line-replying-to-quote"
        >
          {question.text}
        </blockquote>
      </div>
      <Notice
        tone="warning"
        title={t("replyAudienceTitle")}
        body={t("replyAudienceBody")}
        testId="line-reply-audience-warning"
      />
      <div
        aria-hidden="true"
        data-testid="line-reply-bubble"
        className="ml-auto max-h-44 w-fit max-w-[90%] overflow-auto rounded-2xl rounded-tr-sm border border-border bg-success-surface px-3 py-2 text-sm wrap-anywhere whitespace-pre-wrap text-text"
      >
        {draft.trim() || (
          <span className="text-muted">{t("replyPlaceholder")}</span>
        )}
      </div>
      <FormField id={replyFieldId} label={t("replyLabel")} required>
        {(props) => (
          <Textarea
            {...props}
            ref={textareaRef}
            rows={3}
            maxLength={1000}
            value={draft}
            disabled={busy}
            placeholder={t("replyPlaceholder")}
            onChange={(event) => onDraftChange(event.target.value)}
          />
        )}
      </FormField>
      <ErrorNotice message={error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          pending={busy}
          pendingLabel={t("replySending")}
          data-testid="line-reply-submit"
        >
          <Send aria-hidden="true" className="size-4" />
          {t("replySubmit")}
        </Button>
      </div>
    </form>
  );
}

/** Shows the exact reply; confirming it is the group-audience confirmation. */
export function ReplySendDialog({
  groupName,
  review,
  open,
  completionRef,
  busy,
  error,
  onConfirm,
  onDismiss,
}: {
  readonly groupName: string;
  readonly review: ReplyReview | null;
  readonly open: boolean;
  readonly completionRef: Ref<DialogCompletionHandle>;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onConfirm: () => void;
  readonly onDismiss: () => void;
}) {
  const t = useTranslations("CustomerLine");
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onDismiss();
      }}
      title={t("replySendConfirmTitle", { group: groupName })}
      description={t("replyAudienceBody")}
      error={error}
      cancelLabel={t("cancel")}
      confirmLabel={t("replySubmit")}
      confirmIcon={<Send aria-hidden="true" className="size-4" />}
      pendingLabel={t("replySending")}
      pending={busy}
      onConfirm={onConfirm}
      completionRef={completionRef}
      testId="line-reply-send-dialog"
    >
      <blockquote
        className="ml-auto max-h-48 w-fit max-w-[90%] overflow-y-auto rounded-2xl rounded-tr-sm border border-border bg-success-surface px-3 py-2 text-sm wrap-anywhere whitespace-pre-wrap text-text"
        data-testid="line-reply-send-preview"
      >
        {review?.text}
      </blockquote>
    </ConfirmDialog>
  );
}
