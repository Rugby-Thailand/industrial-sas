"use client";

import { Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { cn } from "@/lib/utils";

import { useHrError, WriteFeedback } from "../HrShared";
import { Approvers, type Route } from "./Approvers";
import type { Sending } from "./useSend";

/** The end of every form: what went wrong, who will decide, and Send. */
export function SendPart({
  sending,
  hint,
  refused,
  ready,
  route,
  again,
  onSent,
}: {
  readonly sending: Sending;
  /** What is still missing, or why it cannot be asked for. */
  readonly hint: string | null;
  readonly refused: boolean;
  readonly ready: boolean;
  readonly route: Route | undefined;
  /** The request was sent back before. */
  readonly again: boolean;
  /** A retry found that the request arrived, with the server's answer. */
  readonly onSent: (answer: unknown) => void;
}) {
  const t = useTranslations("Hr.requestForm");
  const reasonOf = useHrError();
  const id = useId();
  const { problem, write } = sending;
  return (
    <>
      {problem !== null ? (
        <Notice
          tone="danger"
          role="alert"
          title={problem === "OFFLINE" ? t("offline") : reasonOf(problem)}
          body={t("kept")}
        />
      ) : write.state.kind === "IDLE" ||
        write.state.kind === "SAVED" ||
        write.state.kind === "PENDING" ? null : (
        <WriteFeedback
          state={write.state}
          onRetry={() =>
            void write.retry().then((result) => {
              if (result.kind === "SAVED") onSent(result.value);
            })
          }
        />
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-44">
          {hint === null ? null : (
            <p
              id={`${id}-hint`}
              role="status"
              className={cn(
                "text-sm leading-6",
                refused ? "text-danger" : "text-muted",
              )}
            >
              {hint}
            </p>
          )}
          {route === undefined ? null : <Approvers route={route} />}
        </div>
        <Button
          type="submit"
          pending={sending.pending}
          pendingLabel={t("sending")}
          disabled={hint !== null || !ready || write.locked}
          aria-describedby={hint === null ? undefined : `${id}-hint`}
        >
          <Send aria-hidden="true" />
          {t(again ? "sendAgain" : "send")}
        </Button>
      </div>
    </>
  );
}
