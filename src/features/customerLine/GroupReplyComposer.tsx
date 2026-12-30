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
import { ReplyBubble } from "./ReplyBubble";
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
      <h3 className="text-sm font-semibold text-text">{t("composerTitle")}</h3>
      <Notice
        tone="warning"
        title={t("replyAudienceTitle")}
        body={t("replyAudienceBody")}
        testId="line-reply-audience-warning"
      />
      <div className="space-y-1">
        <p className="text-xs text-muted" data-testid="line-replying-to">
          {t("replyingTo", { sender: question.senderLabel })}
        </p>
        <blockquote
          className="mr-auto line-clamp-2 w-fit max-w-[90%] rounded-2xl rounded-tl-sm bg-raised px-3 py-2 text-sm wrap-anywhere text-text"
          data-testid="line-replying-to-quote"
        >
          {question.text}
        </blockquote>
        {/* The field below says the same to a screen reader. */}
        <div aria-hidden="true">
          <ReplyBubble
            empty={!draft.trim()}
            className="max-h-44 overflow-auto whitespace-pre-wrap"
            testId="line-reply-bubble"
          >
            {draft.trim() || t("replyLabel")}
          </ReplyBubble>
        </div>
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
      <ReplyBubble
        className="max-h-48 overflow-y-auto whitespace-pre-wrap"
        testId="line-reply-send-preview"
      >
        {review?.text}
      </ReplyBubble>
    </ConfirmDialog>
  );
}
