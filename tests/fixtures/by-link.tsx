import { useInsertionEffect, type ReactNode } from "react";

/**
 * A page that is opened by a link. Next's router writes the address while the
 * new page is drawn, after the page looked at the address for the first time.
 */
export function ByLink({
  to,
  children,
}: {
  readonly to: string;
  readonly children: ReactNode;
}) {
  useInsertionEffect(
    () => window.history.pushState({ __NA: true }, "", to),
    [to],
  );
  return children;
}
