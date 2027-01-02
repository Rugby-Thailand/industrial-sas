import type { ReactNode } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import { ROUTES } from "@/lib/navigation";

/** The head of every view of the floor. */
export function PackHeader({
  title,
  meta,
  leading,
  parent = ROUTES.palletFloor,
  children,
}: {
  readonly title: string;
  readonly meta?: ReactNode;
  readonly leading?: ReactNode;
  /** Where Back goes when somebody came straight here. */
  readonly parent?: string;
  readonly children?: ReactNode;
}) {
  return (
    <PageHeader
      compact
      title={title}
      meta={meta}
      leading={leading}
      backFallbackHref={parent}
    >
      {children}
    </PageHeader>
  );
}
