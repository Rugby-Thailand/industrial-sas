import { Sign } from "@/components/signs/Sign";
import type { PackJob } from "@/lib/convex/stockApi";

/**
 * The customer's round sticker as it is on the wall; nothing for a customer
 * without one. Its name is always written beside it.
 */
export function CustomerSign({
  customer: { colour, company },
  size = 14,
  className,
}: {
  readonly customer: PackJob["customer"];
  readonly size?: number;
  readonly className?: string;
}) {
  return colour !== null && company ? (
    <Sign
      kind="customer"
      colour={colour}
      company={company}
      size={size}
      decorative
      {...(className === undefined ? {} : { className })}
    />
  ) : null;
}
