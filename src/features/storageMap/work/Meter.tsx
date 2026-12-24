import { fullnessStep } from "../engine/looks";
import { cn } from "@/lib/utils";

const FILL = [
  "bg-occupancy-0",
  "bg-occupancy-1",
  "bg-occupancy-2",
  "bg-occupancy-3",
  "bg-occupancy-4",
] as const;

/** How full a spot is, in the colours of the map. The figure stands beside it. */
export function SpaceMeter({
  used,
  room,
  fullPercent,
  className,
}: {
  readonly used: number;
  readonly room: number;
  readonly fullPercent: number;
  readonly className?: string;
}) {
  const share = room ? Math.min(1, used / room) : 0;
  return (
    <Bar
      share={share}
      fill={FILL[fullnessStep(share, fullPercent)]}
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
