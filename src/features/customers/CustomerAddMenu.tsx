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
import type { Id } from "../../../convex/_generated/dataModel";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { NoteSheet } from "./CustomerActivity";
import { ComplaintSheet } from "./CustomerComplaints";
import { ContainerSheet } from "./CustomerContainers";
import { useRecordEditor } from "./CustomerRecordSheet";
import { DocumentSheet } from "./DocumentSheet";

type Kind = "note" | "document" | "complaint" | "container";

/** Everything that can be put on file for this customer, from any tab. */
export function CustomerAddMenu({
  customerId,
  today,
  onAddRequirements,
}: {
  readonly customerId: Id<"customers">;
  readonly today: string | undefined;
  /** Absent once the customer has requirements; they are edited on their card. */
  readonly onAddRequirements?: (() => void) | undefined;
}) {
  const t = useTranslations("CustomerProfile.add");
  const { key, edit, control } = useRecordEditor<Kind>();
  const sheet = (kind: Kind) => ({
    control: {
      ...control,
      open: control.open && key === kind,
      onOpenChange: (open: boolean) =>
        open ? edit(kind) : control.onOpenChange(false),
    },
    customerId,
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
            id: "complaint",
            label: t("complaint"),
            icon: MessageSquareWarning,
            onSelect: () => edit("complaint"),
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
      <ComplaintSheet
        {...sheet("complaint")}
        complaint={undefined}
        canEdit
        today={today}
      />
      <ContainerSheet {...sheet("container")} container={undefined} />
    </>
  );
}
