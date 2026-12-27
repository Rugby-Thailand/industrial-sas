import type { ReactNode } from "react";
import { Sign } from "@/components/signs/Sign";
import type { PackJob } from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";

/** A sticker needs both: a colour and the company that has it. */
export const hasSign = ({ colour, company }: PackJob["customer"]) =>
  colour !== null && company !== null;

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

/**
 * The sticker at the start of a customer's row. Whoever has none gets an empty
 * dashed ring, so that the names stay under each other.
 */
export function CustomerMark({
  customer,
  className,
  children,
}: {
  readonly customer: PackJob["customer"] | null;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  return (
    <span
      className={cn(
        "relative grid size-8 shrink-0 place-items-center rounded-full",
        !(customer && hasSign(customer)) &&
          "border-2 border-dashed border-muted",
        className,
      )}
    >
      {customer ? <CustomerSign customer={customer} size={32} /> : null}
      {children}
    </span>
  );
}
