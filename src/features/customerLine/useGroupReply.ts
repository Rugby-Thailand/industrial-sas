"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import {
  customerLineRefs,
  normalizeLineErrorCode,
  readLineWriteOutcome,
  type LineGroup,
  type LineQuestion,
} from "./lineApi";

/** The exact reply a person confirms for the whole group before it is sent. */
export interface ReplyReview {
  readonly questionId: string;
  readonly text: string;
}

/**
 * One draft per question, the question the person picked (never a silent
 * default), and the send. Send opens a review of the exact text; confirming
 * that review is the group-audience confirmation the backend requires.
 */
export function useGroupReply({
  group,
  replyableQuestions,
  guarded,
}: {
  readonly group: LineGroup;
  readonly replyableQuestions: readonly LineQuestion[];
  /** Drafts can still be sent, so leaving should ask first. */
  readonly guarded: boolean;
}) {
  const t = useTranslations("CustomerLine");
  const queueReply = useMutation(customerLineRefs.queueReply);
  const operation = useAsyncOperation({
    scope: `customer-line-reply:${group._id}`,
    describeError: (code) => t(`errors.${normalizeLineErrorCode(code)}`),
    navigation: "write",
  });

  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(
    null,
  );
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // The review keeps its text while the dialog closes.
  const [review, setReview] = useState<ReplyReview | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const reviewCompletion = useRef<DialogCompletionHandle>(null);
  const closeReviewAfterSend = useRef(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [sentQuestionId, setSentQuestionId] = useState<string | null>(null);

  const activeQuestion =
    replyableQuestions.find((item) => item._id === selectedQuestionId) ?? null;
  const draft = activeQuestion ? (drafts[activeQuestion._id] ?? "") : "";

  useNavigationDraft({
    dirty:
      guarded && Object.values(drafts).some((value) => value.trim() !== ""),
    pending: operation.busy,
    discard: () => {
      setDrafts({});
      setDraftError(null);
    },
  });

  // Once the send settles, the review consumes its own Back entry. This is
  // not a page transition, so drafts for other questions must not prompt
  // (`operation.complete` would ask through the page guard).
  useEffect(() => {
    if (operation.busy || !closeReviewAfterSend.current) return;
    closeReviewAfterSend.current = false;
    reviewCompletion.current?.complete(() => setReviewOpen(false));
  }, [operation.busy]);

  function select(questionId: string) {
    setSelectedQuestionId(questionId);
    setDraftError(null);
  }

  function editDraft(text: string) {
    if (!activeQuestion) return;
    const questionId = activeQuestion._id;
    setDrafts((previous) => ({ ...previous, [questionId]: text }));
    if (draftError) setDraftError(null);
    if (status) setStatus("");
  }

  function requestSend() {
    if (operation.busy || !activeQuestion) return;
    const text = draft.trim();
    if (!text) {
      setDraftError(t("replyRequired"));
      return;
    }
    setDraftError(null);
    setSendError(null);
    operation.setError("");
    setReview({ questionId: activeQuestion._id, text });
    setReviewOpen(true);
  }

  async function confirmSend() {
    if (operation.busy || !review) return;
    const { questionId, text } = review;
    setSendError(null);
    setStatus("");
    await operation.run(
      async () =>
        queueReply({
          groupId: group._id,
          questionId,
          text,
          confirmedAudience: true,
        }),
      (outcome) => {
        const result = readLineWriteOutcome(outcome);
        if (!result.ok) {
          setSendError(t(`errors.${result.code}`));
          return;
        }
        setDrafts((previous) => {
          const next = { ...previous };
          delete next[questionId];
          return next;
        });
        setStatus(t("replyQueuedStatus"));
        setSentQuestionId(questionId);
        closeReviewAfterSend.current = true;
      },
    );
  }

  return {
    activeQuestion,
    draft,
    draftError,
    review,
    reviewOpen,
    reviewCompletion,
    sendError: sendError ?? (operation.error || null),
    busy: operation.busy,
    status,
    sentQuestionId,
    select,
    editDraft,
    requestSend,
    confirmSend,
    dismissReview: () => setReviewOpen(false),
  };
}
