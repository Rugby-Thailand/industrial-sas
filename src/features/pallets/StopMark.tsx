import { Sign } from "@/components/signs/Sign";
import type { PackJob } from "@/lib/convex/stockApi";

/** The number of a stop in the colour of its customer, and the sign beside it. */
export function StopMark({
  stop,
  customer,
}: {
  readonly stop: number;
  readonly customer: PackJob["customer"];
}) {
  const { colour } = customer;
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center gap-1.5">
      <span
        className="grid size-6 place-items-center rounded-full border border-muted text-sm font-semibold tabular-nums"
        style={
          colour === null
            ? undefined
            : {
                borderColor: "transparent",
                background: `var(--token-sign-${colour})`,
                color: `var(--token-sign-${colour}-contrast)`,
              }
        }
      >
        {stop}
      </span>
      {customer.company ? (
        <Sign kind="goods" company={customer.company} size={24} decorative />
      ) : null}
    </span>
  );
}
