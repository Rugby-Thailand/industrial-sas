import type { ReactNode } from "react";
import { STATUS_TONES, type StatusTone } from "./statusTones";

export type BadgeTone = StatusTone;

const TONE_GLYPHS: Readonly<Record<BadgeTone, string>> = {
  neutral: "■",
  accent: "◆",
  success: "●",
  warning: "▲",
  danger: "✕",
  pending: "◐",
  muted: "○",
};

/** The pill's border, fill and ink, from the shared status colours. */
const toneClasses = (tone: BadgeTone) => {
  const { edge, surface, ink } = STATUS_TONES[tone];
  return `${edge} ${surface} ${ink}`;
};

export function StatusBadge({
  tone,
  label,
  title,
  icon,
  children,
}: {
  readonly tone: BadgeTone;

  readonly label: string;

  readonly title?: string;

  readonly icon?: ReactNode;

  readonly children?: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${toneClasses(tone)}`}
      {...(title === undefined ? {} : { title })}
    >
      <span aria-hidden="true" className="shrink-0">
        {icon ?? TONE_GLYPHS[tone]}
      </span>
      <span>{label}</span>
      {children}
    </span>
  );
}
