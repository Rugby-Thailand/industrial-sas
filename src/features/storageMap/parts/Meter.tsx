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

/** How much of something is there. The figures stand beside it. */
export function Meter({
  share,
  className,
}: {
  readonly share: number;
  readonly className?: string | undefined;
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
