import { PageContainer } from "@/components/ui/PageContainer";
import type { ReactNode } from "react";

export default function HrLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return <PageContainer size="wide">{children}</PageContainer>;
}
