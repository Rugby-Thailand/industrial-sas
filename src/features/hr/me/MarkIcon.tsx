import { cn } from "@/lib/utils";

import { MARK_LOOK, type DayMark } from "./dayMark";

/** The picture of a day; a fine day is a dot. */
export function MarkIcon({ mark }: { readonly mark: DayMark }) {
  const { icon: Icon, ink } = MARK_LOOK[mark];
  return Icon === null ? (
    <span
      aria-hidden="true"
      className={cn(
        "size-1.5 shrink-0 rounded-full forced-colors:bg-[CanvasText]",
        ink,
      )}
    />
  ) : (
    <Icon aria-hidden="true" className={cn("size-4 shrink-0", ink)} />
  );
}
