import type { ReactNode } from "react";
import { PageContainer } from "@/components/ui/PageContainer";

export default function FinishedGoodsLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return <PageContainer>{children}</PageContainer>;
}
