import { cn } from "@/lib/utils";

/** How much of something is there. The figures stand beside it. */
export function Meter({
  share,
  className,
}: {
  readonly share: number;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "block h-1.5 overflow-hidden rounded-full bg-data-track",
        className,
      )}
    >
      <span
        className="block h-full rounded-full bg-data-1"
        style={{ width: `${Math.min(1, Math.max(0, share)) * 100}%` }}
      />
    </span>
  );
}
