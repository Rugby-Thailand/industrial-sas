"use client";

import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * An answer on the side of the chat where the group will see it. It is an
 * outline as long as there is no answer, so that nothing looks sent.
 */
export function ReplyBubble({
  children,
  empty = false,
  sent = false,
  lands = false,
  className,
  testId,
}: {
  readonly children: ReactNode;
  readonly empty?: boolean;
  /** LINE has it. */
  readonly sent?: boolean;
  /** It was sent from this page just now. */
  readonly lands?: boolean;
  readonly className?: string;
  readonly testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className={cn(
        "ml-auto w-fit max-w-[90%] rounded-2xl rounded-tr-sm border px-3 py-2 text-sm wrap-anywhere",
        empty
          ? "border-dashed border-border-strong text-muted"
          : "border-border bg-accent-surface text-text",
        lands && "reply-lands",
        className,
      )}
    >
      {children}
      {sent ? (
        <Check
          aria-hidden="true"
          strokeWidth={3}
          className={cn(
            "ml-1.5 inline size-4 align-text-bottom text-success",
            lands && "sent-tick",
          )}
        />
      ) : null}
    </div>
  );
}
