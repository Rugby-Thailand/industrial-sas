"use client";

import { useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { flushSync } from "react-dom";
import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { EmptyState } from "@/components/ui/EmptyState";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { useCursorStack } from "@/hooks/useCursorStack";
import { GroupQuestionList } from "./GroupQuestionList";
import { GroupReplyComposer, ReplySendDialog } from "./GroupReplyComposer";
import { customerLineRefs, type LineGroup } from "./lineApi";
import { useGroupReply } from "./useGroupReply";

export function GroupQuestionsSection({
  group,
  oaReady,
  canSend,
  retired,
}: {
  readonly group: LineGroup;
  readonly oaReady: boolean;
  readonly canSend: boolean;
  readonly retired: boolean;
}) {
  const t = useTranslations("CustomerLine");
  const pages = useCursorStack();
  const activeCursor = pages.cursor;
  const questionsOutcome = useQuery(customerLineRefs.listQuestions, {
    groupId: group._id,
    ...(activeCursor ? { cursor: activeCursor } : {}),
  });

  const loading = questionsOutcome === undefined;
  const denied = questionsOutcome !== undefined && !questionsOutcome.ok;
  const page = questionsOutcome?.ok ? questionsOutcome.value : null;
  const questions = page?.page ?? [];
  const replyableQuestions = questions.filter(
    (item) => item.state === "open" || item.state === "failed",
  );
  const writable = group.state === "active" && oaReady && canSend;
  const reply = useGroupReply({
    group,
    replyableQuestions,
    guarded: !retired && canSend && group.state === "active",
  });
  const composerRef = useRef<HTMLTextAreaElement>(null);

  function selectQuestion(questionId: string) {
    // Mount the composer for this question, then move focus to its message.
    flushSync(() => reply.select(questionId));
    composerRef.current?.focus();
  }

  return (
    <Panel as="section" className="space-y-4">
      <SectionHeader
        title={t("questionsTitle")}
        helpText={t("questionsDescription")}
      />

      {loading ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      ) : denied ? (
        <LedgerPanelStatus
          state={{
            kind: "DENIED",
            requestId: questionsOutcome.denial.requestId,
          }}
        />
      ) : questions.length === 0 ? (
        <EmptyState
          compact
          title={t("questionsEmpty")}
          testId="line-questions-empty"
        />
      ) : (
        <GroupQuestionList
          questions={questions}
          selectedQuestionId={reply.activeQuestion?._id ?? null}
          sentQuestionId={reply.sentQuestionId}
          selectable={writable}
          onSelect={selectQuestion}
        />
      )}

      <CursorPagination
        {...pages.controls(page?.continueCursor, loading)}
        label={t("questionsTitle")}
        testIdPrefix="line-questions"
      />

      <p role="status" className="text-xs text-muted">
        {reply.status}
      </p>

      {writable && reply.activeQuestion ? (
        <GroupReplyComposer
          question={reply.activeQuestion}
          draft={reply.draft}
          busy={reply.busy}
          error={reply.draftError}
          textareaRef={composerRef}
          onDraftChange={reply.editDraft}
          onSend={reply.requestSend}
        />
      ) : null}
      {writable && !reply.activeQuestion && replyableQuestions.length > 0 ? (
        <p
          className="border-t border-border pt-4 text-sm text-muted"
          data-testid="line-reply-choose-question"
        >
          {t("replyChooseQuestion")}
        </p>
      ) : null}

      <ReplySendDialog
        groupName={group.name}
        review={reply.review}
        open={reply.reviewOpen}
        completionRef={reply.reviewCompletion}
        busy={reply.busy}
        error={reply.sendError}
        onConfirm={() => void reply.confirmSend()}
        onDismiss={reply.dismissReview}
      />
    </Panel>
  );
}
