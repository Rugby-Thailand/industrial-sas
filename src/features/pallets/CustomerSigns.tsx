import type { ReactNode } from "react";
import type { PackJob } from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";
import { CustomerSign, hasSign } from "./CustomerSign";

/** The customers of a truck in little room: their signs, or else their names. */
export function CustomerSigns({
  customers,
  children,
}: {
  readonly customers: readonly PackJob["customer"][];
  /** In front of them. */
  readonly children?: ReactNode;
}) {
  return (
    // Wide enough that two customers are not read as one name.
    <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      {children}
      {customers.map((customer) => (
        <span key={customer.id} title={customer.name}>
          <CustomerSign customer={customer} size={20} />
          <span
            className={cn(
              hasSign(customer)
                ? "sr-only"
                : "block max-w-24 truncate text-xs text-muted",
            )}
          >
            {customer.name}
          </span>
        </span>
      ))}
    </span>
  );
}
