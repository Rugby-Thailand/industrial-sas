"use client";

import { useFormatter, useTranslations } from "next-intl";
import { optionClasses } from "@/components/ui/optionClasses";
import { cn } from "@/lib/utils";
import type { LineQuestion } from "./lineApi";
import { QuestionStateBadge } from "./lineShared";

export function GroupQuestionList({
  questions,
  selectedQuestionId,
  selectable,
  onSelect,
}: {
  readonly questions: readonly LineQuestion[];
  readonly selectedQuestionId: string | null;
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
        const timeLabel = format.dateTime(question.createdAt, {
          dateStyle: "short",
          timeStyle: "short",
        });
        return (
          <li
            key={question._id}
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
              <div className="ml-4 rounded-md border border-border bg-accent-surface px-3 py-2 text-sm wrap-anywhere text-text">
                <p className="text-xs font-semibold text-link">
                  {t("replyPrefix")}
                </p>
                <p className="mt-0.5 whitespace-pre-line">
                  {question.replyText}
                </p>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
