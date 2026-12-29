import { UnsavedAnswers } from "@/features/hr/approvals/UnsavedAnswers";
import { PageContainer } from "@/components/ui/PageContainer";
import type { ReactNode } from "react";

export default function HrLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <PageContainer size="wide">
      <UnsavedAnswers />
      {children}
    </PageContainer>
  );
}
