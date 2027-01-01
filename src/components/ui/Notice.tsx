import {
  CircleAlert,
  CircleCheck,
  Clock,
  Info,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

import { type BadgeTone } from "./StatusBadge";

const TONE_SURFACE: Readonly<Record<BadgeTone, string>> = {
  neutral: "bg-surface",
  accent: "bg-accent-surface",
  success: "bg-success-surface",
  warning: "bg-warning-surface",
  danger: "bg-danger-surface",
  pending: "bg-pending-surface",
  muted: "bg-surface",
};

const TONE_BORDER: Readonly<Record<BadgeTone, string>> = {
  neutral: "border-border",
  accent: "border-link/70 border-l-[3px] border-l-link",
  success: "border-badge-success/70 border-l-[3px] border-l-badge-success",
  warning: "border-badge-warning/70 border-l-[3px] border-l-badge-warning",
  danger: "border-badge-danger/70 border-l-[3px] border-l-badge-danger",
  pending: "border-badge-pending/70 border-l-[3px] border-l-badge-pending",
  muted: "border-border",
};

const TONE_TITLE_CLASSES: Readonly<Record<BadgeTone, string>> = {
  neutral: "text-text",
  accent: "text-link",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  pending: "text-pending",
  muted: "text-muted",
};

const TONE_ICONS: Readonly<Partial<Record<BadgeTone, LucideIcon>>> = {
  accent: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  danger: CircleAlert,
  pending: Clock,
};

/**
 * A message in the page. The title and a short body share a line and wrap
 * together when they don't fit.
 */
export function Notice({
  tone = "neutral",
  title,
  body,
  role = "status",
  testId,
  layout,
  action,
  children,
  className,
}: {
  readonly tone?: BadgeTone;
  readonly title: string;
  readonly body?: string;
  /** `none` inside a region that says its own changes. */
  readonly role?: "status" | "alert" | "none";
  readonly testId?: string;
  readonly layout?: "inline" | "row" | "panel";
  readonly action?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  const hasDetails = children != null && children !== false;
  const presentation = layout ?? (hasDetails ? "panel" : "row");
  const Icon = TONE_ICONS[tone];
  const hasAction = action != null && action !== false;
  return (
    <div
      role={hasAction ? undefined : role}
      {...(testId === undefined ? {} : { "data-testid": testId })}
      className={cn(
        "min-w-0 text-sm",
        presentation === "inline"
          ? "py-1"
          : cn(
              "rounded-lg border px-3",
              TONE_BORDER[tone],
              TONE_SURFACE[tone],
              presentation === "panel"
                ? "py-2.5"
                : hasAction
                  ? "py-0.5"
                  : "py-1.5",
            ),
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <div
          role={hasAction ? role : undefined}
          className="flex min-w-0 flex-[1_1_10rem] gap-2 wrap-anywhere"
        >
          {Icon && presentation !== "inline" ? (
            <Icon
              aria-hidden="true"
              className={cn("mt-0.5 size-4 shrink-0", TONE_TITLE_CLASSES[tone])}
            />
          ) : null}
          <div className="flex min-w-0 flex-1 flex-wrap gap-x-2">
            <p
              className={cn(
                "leading-5 font-semibold",
                TONE_TITLE_CLASSES[tone],
              )}
            >
              {title}
            </p>
            {body ? <p className="leading-5 text-text">{body}</p> : null}
          </div>
        </div>
        {hasAction ? (
          <div className="max-w-full [&_a]:whitespace-normal [&_button]:whitespace-normal">
            {action}
          </div>
        ) : null}
      </div>
      {hasDetails ? <div className="mt-2">{children}</div> : null}
    </div>
  );
}

export function ErrorNotice({ message }: { readonly message?: string | null }) {
  return message ? (
    <Notice layout="inline" tone="danger" title={message} role="alert" />
  ) : null;
}
