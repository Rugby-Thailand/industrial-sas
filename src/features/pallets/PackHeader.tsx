import type { ReactNode } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import { ROUTES } from "@/lib/navigation";

/** The head of every view of the packing screen. */
export function PackHeader({
  title,
  meta,
  children,
}: {
  readonly title: string;
  readonly meta?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <PageHeader
      compact
      title={title}
      meta={meta}
      backFallbackHref={ROUTES.palletFloor}
    >
      {children}
    </PageHeader>
  );
}
