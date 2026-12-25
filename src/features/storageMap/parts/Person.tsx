import { initialsOf } from "@/lib/initials";
import { cn } from "@/lib/utils";

/**
 * Who did it, in the room of two letters. The whole name is there for a
 * screen reader, and for a mouse that rests on it.
 */
export function Person({
  name,
  said = name,
  className,
}: {
  readonly name: string;
  /** With what they did, such as "planned by Nok". */
  readonly said?: string;
  readonly className?: string;
}) {
  return (
    <span
      title={said}
      className={cn(
        "inline-grid size-5 shrink-0 place-items-center rounded-full bg-raised align-middle text-[0.625rem] leading-none font-semibold text-muted ring-1 ring-border ring-inset",
        className,
      )}
    >
      <span aria-hidden="true">{initialsOf(name)}</span>
      <span className="sr-only">{said}</span>
    </span>
  );
}
