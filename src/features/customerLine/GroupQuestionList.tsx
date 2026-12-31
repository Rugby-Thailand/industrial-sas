"use client";

import { useFormatter, useTranslations } from "next-intl";
import { optionClasses } from "@/components/ui/optionClasses";
import { cn } from "@/lib/utils";
import type { LineQuestion } from "./lineApi";
import { QuestionStateBadge } from "./lineShared";
import { ReplyBubble } from "./ReplyBubble";

/** The answer was written below the list, maybe far from its question. */
function bringIntoView(question: HTMLLIElement | null) {
  question?.scrollIntoView({ block: "nearest" });
}

export function GroupQuestionList({
  questions,
  selectedQuestionId,
  sentQuestionId,
  selectable,
  onSelect,
}: {
  readonly questions: readonly LineQuestion[];
  readonly selectedQuestionId: string | null;
  /** The one answered from this page just now. */
  readonly sentQuestionId: string | null;
  /** Open and failed questions can be picked for a reply. */
  readonly selectable: boolean;
  readonly onSelect: (questionId: string) => void;
}) {
  const t = useTranslations("CustomerLine");
  const format = useFormatter();
  return (
    <ul className="space-y-3" data-testid="line-questions-list">
      {questions.map((question) => {
        const isSelected = selectedQuestionId === question._id;
        const justSent =
          sentQuestionId === question._id && question.state !== "open";
        const timeLabel = format.dateTime(question.createdAt, {
          dateStyle: "short",
          timeStyle: "short",
        });
        return (
          <li
            key={question._id}
            ref={justSent ? bringIntoView : undefined}
            className="space-y-2 rounded-lg border border-border bg-raised/40 p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span className="font-semibold text-text">
                {question.senderLabel}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <span className="tabular-nums">{timeLabel}</span>
                <QuestionStateBadge state={question.state} />
              </div>
            </div>
            {(question.state === "open" || question.state === "failed") &&
            selectable ? (
              <button
                type="button"
                aria-pressed={isSelected}
                aria-label={t("selectQuestionWithText", {
                  sender: question.senderLabel,
                  question: question.text,
                })}
                onClick={() => onSelect(question._id)}
                data-testid={`line-question-select-${question._id}`}
                className={cn(
                  "w-full rounded-md border p-2.5 text-left text-sm wrap-anywhere transition-colors focus-visible:outline-2 focus-visible:outline-link",
                  optionClasses(isSelected),
                )}
              >
                <span className="block">{question.text}</span>
                {isSelected ? (
                  <span className="mt-1 block text-xs font-semibold">
                    {t("selectedForReply")}
                  </span>
                ) : null}
              </button>
            ) : (
              <p className="rounded-md bg-surface p-2.5 text-sm wrap-anywhere text-text">
                {question.text}
              </p>
            )}
            {question.replyText ? (
              <ReplyBubble
                sent={question.state === "accepted"}
                lands={justSent}
              >
                <span className="block text-xs font-semibold text-link">
                  {t("replyPrefix")}
                </span>
                <span className="whitespace-pre-line">
                  {question.replyText}
                </span>
              </ReplyBubble>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
