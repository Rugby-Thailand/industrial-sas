import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export interface Fact {
  readonly id: string;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly value: ReactNode;
  /** A small line under the value, such as what is still missing. */
  readonly note?: ReactNode;
  /** An icon button after the value. */
  readonly action?: ReactNode;
}

/** Facts about one person, one a line: an icon, what it is, and the value. */
export function FactRows({
  items,
  testId,
}: {
  readonly items: readonly Fact[];
  readonly testId?: string;
}) {
  return (
    <dl
      className="divide-y divide-border"
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      {items.map(({ id, icon: Icon, label, value, note, action }) => (
        <div
          key={id}
          className="flex min-h-11 items-center gap-3 py-1.5 text-sm leading-6"
        >
          <dt className="flex max-w-[50%] min-w-0 shrink-0 items-center gap-3 text-text">
            <Icon
              aria-hidden="true"
              className="size-[18px] shrink-0 text-muted"
            />
            <span className="min-w-0">{label}</span>
          </dt>
          <dd className="flex min-w-0 flex-1 items-center justify-end gap-1 text-right">
            <div className="min-w-0 font-medium wrap-anywhere text-text">
              {value}
              {note}
            </div>
            {action}
          </dd>
        </div>
      ))}
    </dl>
  );
}
