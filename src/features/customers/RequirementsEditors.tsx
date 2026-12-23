"use client";

import { useQuery } from "@/lib/convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useRecordEditor } from "./CustomerRecordSheet";
import { answered, type SavedRequirements } from "./customerRecords";
import { RequirementsAssist } from "./RequirementsAssist";
import { RequirementsSheet } from "./RequirementsSheet";

/** Opens the requirements form, or Edit with AI on a document when named. */
export function useRequirementsEditor() {
  const sheet = useRecordEditor();
  const assistant = useRecordEditor();
  return {
    sheet,
    assistant,
    edit: () => sheet.edit(null),
    assist: (documentId?: string) => assistant.edit(documentId ?? null),
  };
}

/** Both ways to change requirements; one pair serves the whole page. */
export function RequirementsEditors({
  editor: { sheet, assistant },
  customerId,
  requirements,
}: {
  readonly editor: ReturnType<typeof useRequirementsEditor>;
  readonly customerId: Id<"customers">;
  readonly requirements: SavedRequirements | null;
}) {
  const outcome = useQuery(
    api.customers.documents.listCustomerDocuments,
    sheet.control.open || assistant.control.open ? { customerId } : "skip",
  );
  const documents = answered(outcome) ?? [];
  const shared = { customerId, requirements, documents };
  return (
    <>
      <RequirementsSheet control={sheet.control} {...shared} />
      <RequirementsAssist
        control={assistant.control}
        documentId={assistant.key}
        documentsLoading={outcome === undefined}
        {...shared}
      />
    </>
  );
}
