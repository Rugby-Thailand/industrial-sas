import { MapPin, QrCode } from "lucide-react";

import { cn } from "@/lib/utils";

import {
  MAX_PLACE_RADIUS,
  MIN_PLACE_RADIUS,
} from "../../../../convex/model/hr/clockPlace";

/** Ten metres to five kilometres, each ten times as far the same step wider. */
const reach = (meters: number) =>
  (Math.log(meters) - Math.log(MIN_PLACE_RADIUS)) /
  (Math.log(MAX_PLACE_RADIUS) - Math.log(MIN_PLACE_RADIUS));

/**
 * A place as a picture: the pin with the circle people can clock in from, or
 * the code they scan. The numbers stand beside it in words.
 */
export function PlacePicture({
  radius,
  qr = false,
  off = false,
  className,
}: {
  /** Metres; left out while the place has no circle yet. */
  readonly radius?: number | undefined;
  readonly qr?: boolean;
  readonly off?: boolean;
  readonly className?: string;
}) {
  const Icon = qr ? QrCode : MapPin;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative grid h-36 w-full place-items-center overflow-hidden rounded-md bg-raised bg-[radial-gradient(var(--color-border-strong)_0.5px,transparent_1px)] bg-size-[14px_14px]",
        className,
      )}
    >
      {radius === undefined || qr ? null : (
        <span
          className={cn(
            "absolute aspect-square rounded-full border-2 transition-[height] duration-150 motion-reduce:transition-none",
            off
              ? "border-dashed border-border-strong"
              : "border-link bg-link/15",
          )}
          style={{ height: `${28 + reach(radius) * 66}%` }}
        />
      )}
      <Icon
        className={cn(
          "relative size-7",
          off || (radius === undefined && !qr) ? "text-muted" : "text-link",
        )}
      />
    </span>
  );
}
