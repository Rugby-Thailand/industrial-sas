import { cn } from "@/lib/utils";

const TONES = {
  one: "bg-data-1",
  two: "bg-data-2",
  neutral: "bg-data-neutral",
  warning: "bg-warning",
  danger: "bg-danger",
} as const;

export interface Part {
  readonly key: string;
  readonly label: string;
  readonly share: number;
  readonly figure: string;
  readonly tone: keyof typeof TONES;
  readonly onOpen?: (() => void) | undefined;
}

/**
 * What a whole is made of: one bar, and what each part of it is. A whole of
 * the first part only, such as all free, needs none.
 */
export function SplitBar({ parts }: { readonly parts: readonly Part[] }) {
  const shown = parts.filter(({ share }) => share > 0);
  if (shown.length === 0 || (shown.length === 1 && shown[0] === parts[0]))
    return null;
  return (
    <div className="space-y-1.5">
      <div aria-hidden="true" data-visual="" className="flex h-2.5 gap-0.5">
        {shown.map(({ key, share, tone }) => (
          <span
            key={key}
            className={cn("min-w-1.5 rounded-sm", TONES[tone])}
            style={{ flex: `${share} 1 0` }}
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs leading-4 text-muted">
        {shown.map(({ key, label, figure, tone, onOpen }) => {
          const content = (
            <>
              <span
                aria-hidden="true"
                className={cn("size-2 rounded-full", TONES[tone])}
              />
              {label}
              <strong className="font-semibold text-text">{figure}</strong>
            </>
          );
          const line = "flex items-center gap-1.5 tabular-nums";
          return (
            <li key={key}>
              {onOpen ? (
                <button
                  type="button"
                  onClick={onOpen}
                  className={cn(
                    line,
                    "relative cursor-pointer rounded-sm underline-offset-2 focus-ring after:absolute after:inset-x-0 after:-inset-y-2.5 after:content-[''] hover:underline",
                  )}
                >
                  {content}
                </button>
              ) : (
                <span className={line}>{content}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
