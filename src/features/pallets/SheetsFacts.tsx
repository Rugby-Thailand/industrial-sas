import type { ReactNode } from "react";
import type { PackJob } from "@/lib/convex/stockApi";
import { CustomerMark } from "./CustomerSign";

/** Whose job it is and what it makes, on the page of its old sheets. */
export function SheetsFacts({
  customer,
  product,
  facts,
  children,
}: {
  readonly customer: PackJob["customer"] | null;
  readonly product: string | null;
  /** Each on its own line, such as the day. */
  readonly facts: readonly string[];
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <CustomerMark customer={customer} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        {customer ? (
          <p className="text-lg leading-tight font-semibold wrap-anywhere">
            {customer.name}
          </p>
        ) : null}
        {product ? (
          <p className="text-sm wrap-anywhere text-muted">{product}</p>
        ) : null}
        {facts.map((fact) => (
          <p key={fact} className="text-base font-medium">
            {fact}
          </p>
        ))}
      </div>
      {children}
    </div>
  );
}
