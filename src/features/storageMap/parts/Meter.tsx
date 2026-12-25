import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * How full a spot is; the figure stands beside it. In one calm colour: most
 * spots hold one pallet, so a full one is nothing to warn about.
 */
export function SpaceMeter({
  used,
  room,
  className,
}: {
  readonly used: number;
  readonly room: number;
  readonly className?: string;
}) {
  return <Meter share={room ? used / room : 0} className={className} />;
}

const TONES = {
  calm: "bg-data-1",
  warning: "bg-warning",
  danger: "bg-danger",
} as const;

/** How much of something is there. The figures stand beside it. */
export function Meter({
  share,
  tone = "calm",
  className,
}: {
  readonly share: number;
  readonly tone?: keyof typeof TONES;
  readonly className?: string | undefined;
}) {
  return (
    <span
      aria-hidden="true"
      data-visual=""
      className={cn(
        "block h-1.5 overflow-hidden rounded-full bg-data-track",
        className,
      )}
    >
      <span
        className={cn("block h-full rounded-full", TONES[tone])}
        style={{ width: `${Math.min(1, Math.max(0, share)) * 100}%` }}
      />
    </span>
  );
}

/** A figure with its bar, so the long and the short ones show at a glance. */
export function Figure({
  share,
  tone,
  said,
  children,
  wide = false,
}: {
  readonly share: number;
  readonly tone?: "calm" | "warning" | "danger";
  /** The whole sentence, where the figure is only a number. */
  readonly said?: string;
  readonly children: ReactNode;
  readonly wide?: boolean;
}) {
  return (
    <span title={said} className="flex items-center justify-end gap-2">
      <Meter share={share} {...(tone && { tone })} className="w-14" />
      <span
        aria-hidden={said !== undefined}
        className={cn("text-right", wide ? "min-w-25" : "min-w-10")}
      >
        {children}
      </span>
      {said ? <span className="sr-only">{said}</span> : null}
    </span>
  );
}
