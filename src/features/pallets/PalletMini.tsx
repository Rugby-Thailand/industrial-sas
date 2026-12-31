import { Check, OctagonX, Truck } from "lucide-react";
import { cn } from "@/lib/utils";
import { Box } from "./PalletPicture";

const [W, D, WOOD, LOAD] = [30, 26, 4, 34];

/**
 * One pallet as somebody at the truck sees it: in its customer's colour once
 * it is on, as high as what goes along, and pale when it goes elsewhere.
 */
export function PalletMini({
  paint,
  part = 1,
  mark,
  pale = false,
  size = "small",
}: {
  /** Left out: the colour of cardboard. */
  readonly paint?: string | undefined;
  /** 1 is the whole pallet. */
  readonly part?: number;
  readonly mark?: "scanned" | "hold" | "truck" | undefined;
  readonly pale?: boolean;
  /** Big where a few of them are the whole screen. */
  readonly size?: "small" | "big" | "tiny";
}) {
  const high = Math.max(6, LOAD * part);
  const Icon = mark && { scanned: Check, hold: OctagonX, truck: Truck }[mark];
  return (
    <span
      className={cn(
        "relative block",
        size === "big" ? "w-16" : size === "tiny" ? "w-5" : "w-9",
      )}
    >
      <svg
        viewBox="-27 -39 58 69"
        aria-hidden="true"
        className={cn("block w-full", pale && "opacity-35")}
      >
        <Box at={[0, 0, 0]} size={[W, D, WOOD]} />
        {part < 1 ? (
          <g className="pallet-outline">
            <Box
              at={[0, 0, WOOD]}
              size={[W, D, LOAD]}
              paint="var(--plan-background)"
            />
          </g>
        ) : null}
        {part > 0 ? (
          <Box at={[0, 0, WOOD]} size={[W, D, high]} paint={paint} />
        ) : null}
      </svg>
      {Icon ? (
        <span
          aria-hidden="true"
          className={cn(
            "absolute grid place-items-center",
            mark === "truck"
              ? "right-0 bottom-0 size-3.5 rounded-xs bg-background text-success"
              : "-top-0.5 right-0 size-4 rounded-full",
            mark === "scanned" && "bg-success text-background",
            mark === "hold" && "bg-danger text-background",
          )}
        >
          <Icon
            className={
              mark === "scanned" || mark === "truck" ? "size-3" : "size-3.5"
            }
          />
        </span>
      ) : null}
    </span>
  );
}
