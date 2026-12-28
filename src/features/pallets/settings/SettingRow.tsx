import type { ReactNode } from "react";

/** One thing that can be set: what it is, a word why, and its control. */
export function SettingRow({
  mark,
  title,
  why,
  children,
}: {
  /** An icon or a sign, hidden from a screen reader. */
  readonly mark: ReactNode;
  readonly title: string;
  readonly why?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex min-h-14 items-center gap-3 py-2">
      {mark}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{title}</span>
        {why ? <span className="block text-xs text-muted">{why}</span> : null}
      </span>
      {children}
    </li>
  );
}
