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
  return (
    <Bar
      share={room ? Math.min(1, used / room) : 0}
      fill="bg-data-1"
      className={className}
    />
  );
}

/** How much of the least stock is there. */
export function StockMeter({ share }: { readonly share: number }) {
  return <Bar share={Math.min(1, share)} fill="bg-data-1" className="w-20" />;
}

function Bar({
  share,
  fill,
  className,
}: {
  readonly share: number;
  readonly fill: string;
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
        className={cn("block h-full rounded-full", fill)}
        style={{ width: `${share * 100}%` }}
      />
    </span>
  );
}
