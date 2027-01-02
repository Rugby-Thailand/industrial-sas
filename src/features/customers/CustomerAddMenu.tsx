"use client";

import {
  ClipboardList,
  FileText,
  MessageSquareWarning,
  Package,
  Plus,
  StickyNote,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { NoteSheet } from "./CustomerActivity";
import { ContainerSheet } from "./CustomerContainers";
import { useRecordEditor } from "./CustomerRecordSheet";
import { DocumentSheet } from "./DocumentSheet";
import type { ProblemCustomer } from "./problemDraft";
import { NewProblemSheet } from "./ProblemForm";

type Kind = "note" | "document" | "problem" | "container";

/** Everything that can be put on file for this customer, from any tab. */
export function CustomerAddMenu({
  customer,
  onAddRequirements,
}: {
  readonly customer: ProblemCustomer;
  /** Absent once the customer has requirements; they are edited on their card. */
  readonly onAddRequirements?: (() => void) | undefined;
}) {
  const t = useTranslations("CustomerProfile.add");
  const { key, edit, control } = useRecordEditor<Kind>();
  const controlOf = (kind: Kind) => ({
    ...control,
    open: control.open && key === kind,
    onOpenChange: (open: boolean) =>
      open ? edit(kind) : control.onOpenChange(false),
  });
  const sheet = (kind: Kind) => ({
    control: controlOf(kind),
    customerId: customer.customerId,
  });
  return (
    <>
      <ActionMenu
        actions={[
          {
            id: "note",
            label: t("note"),
            icon: StickyNote,
            onSelect: () => edit("note"),
          },
          {
            id: "document",
            label: t("document"),
            icon: FileText,
            onSelect: () => edit("document"),
          },
          {
            id: "problem",
            label: t("problem"),
            icon: MessageSquareWarning,
            onSelect: () => edit("problem"),
          },
          ...(onAddRequirements
            ? [
                {
                  id: "requirements",
                  label: t("requirements"),
                  icon: ClipboardList,
                  onSelect: onAddRequirements,
                },
              ]
            : []),
          {
            id: "container",
            label: t("container"),
            icon: Package,
            onSelect: () => edit("container"),
          },
        ]}
      >
        <Button type="button" variant="outline">
          <Plus aria-hidden="true" />
          {t("menu")}
        </Button>
      </ActionMenu>
      <NoteSheet {...sheet("note")} />
      <DocumentSheet
        {...sheet("document")}
        document={undefined}
        replace={false}
      />
      <NewProblemSheet control={controlOf("problem")} start={{ customer }} />
      <ContainerSheet {...sheet("container")} container={undefined} />
    </>
  );
}
