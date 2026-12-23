"use client";

import { useMutation } from "@/lib/convex/react";
import { Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { ChangeList, type Change } from "@/components/ui/ChangeList";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { Textarea } from "@/components/ui/textarea";
import { useFinishSaved } from "@/hooks/useFinishSaved";
import type { CustomerRequirements } from "../../../convex/model/customers/requirements";
import {
  MAX_SETUP_TEXT,
  mergeRequirements,
} from "../../../convex/model/customers/setupAi";
import type { RecordSheetProps } from "./CustomerRecordSheet";
import {
  documentLabel,
  type CustomerDocument,
  type SavedRequirements,
} from "./customerRecords";
import { useCustomerCommand } from "./useCustomerCommand";
import { useRequirementFacts } from "./useRequirementFacts";
import { useSetupProposal } from "./useSetupProposal";

interface AssistProps {
  readonly customerId: Id<"customers">;
  readonly requirements: SavedRequirements | null;
  readonly documents: readonly CustomerDocument[];
  /** The documents are not known yet. */
  readonly documentsLoading: boolean;
  /** Read this document first, such as a newer revision. */
  readonly documentId?: string | null;
}
interface Review {
  /** What AI read, to compare again when someone else saves meanwhile. */
  readonly proposed: CustomerRequirements;
  readonly readFrom: string | undefined;
  readonly merged: CustomerRequirements;
  readonly changes: readonly Change[];
  readonly version: number;
  readonly sourceDocumentId: string | undefined;
}

/**
 * Edit with AI: text or an uploaded manual in, the old and new requirements
 * side by side out. Nothing is saved until the person confirms.
 */
export function RequirementsAssist({
  control: { open, onOpenChange },
  ...form
}: RecordSheetProps<AssistProps>) {
  const t = useTranslations("CustomerProfile.assist");
  const common = useTranslations("CustomerProfile");
  const completion = useRef<DialogCompletionHandle | null>(null);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      completionRef={completion}
      backPending={saving}
    >
      <DialogContent
        size="sm"
        closeLabel={common("close")}
        showCloseButton={!saving && !asking}
      >
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        {open ? (
          <AssistForm
            {...form}
            completion={completion}
            close={() => onOpenChange(false)}
            saving={saving}
            onSaving={setSaving}
            onAsking={setAsking}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AssistForm({
  customerId,
  requirements,
  documents,
  documentsLoading,
  documentId: firstDocumentId,
  completion,
  close,
  saving,
  onSaving,
  onAsking,
}: AssistProps & {
  readonly completion: RefObject<DialogCompletionHandle | null>;
  readonly close: () => void;
  /** The dialog can't be left yet, as it last heard. */
  readonly saving: boolean;
  readonly onSaving: (saving: boolean) => void;
  readonly onAsking: (asking: boolean) => void;
}) {
  const t = useTranslations("CustomerProfile.assist");
  const common = useTranslations("CustomerProfile");
  const words = useTranslations("CustomerProfile.requirements");
  const id = useId();
  const factsOf = useRequirementFacts();
  const save = useMutation(api.customers.requirements.saveCustomerRequirements);
  const command = useCustomerCommand(`requirements-ai:${customerId}`);
  const proposal = useSetupProposal(customerId);
  const [text, setText] = useState("");
  const [documentId, setDocumentId] = useState(firstDocumentId ?? "");
  const [review, setReview] = useState<Review>();
  const [reviewing, setReviewing] = useState(false);
  const reviewCompletion = useRef<DialogCompletionHandle | null>(null);
  const document = documents.find((entry) => entry.documentId === documentId);
  /** Asked to read a document that is still on its way. */
  const opening = documentsLoading && documentId !== "";
  // Reading takes a while, and someone else can save meanwhile.
  const latest = useRef(requirements);
  useEffect(() => {
    latest.current = requirements;
  });
  useLayoutEffect(() => {
    onSaving(command.busy);
    return () => onSaving(false);
  }, [command.busy, onSaving]);
  useLayoutEffect(() => {
    onAsking(proposal.asking);
    return () => onAsking(false);
  }, [proposal.asking, onAsking]);
  const guard = useNavigationDraft({
    dirty: text.trim() !== "" || review !== undefined,
    pending: command.busy,
    discard: () => {
      proposal.cancel();
      setText("");
      setReview(undefined);
    },
  });

  const finish = useFinishSaved(guard, command.busy || saving, () =>
    reviewCompletion.current?.complete(() => {
      setReviewing(false);
      completion.current?.complete(close);
    }),
  );

  /** What was read against what is saved, ready to confirm. */
  function compare(
    proposed: CustomerRequirements,
    readFrom: string | undefined,
    saved: SavedRequirements | null,
  ) {
    const merged = mergeRequirements(
      saved && {
        ...saved,
        rules: saved.rules.map(({ text: rule, appliesTo }) => ({
          text: rule,
          appliesTo,
        })),
      },
      proposed,
    );
    const before = factsOf(saved);
    const changes = factsOf(merged).flatMap((fact) => {
      const old = before.find((entry) => entry.id === fact.id)?.value;
      return old === fact.value
        ? []
        : [
            {
              id: fact.id,
              label: fact.label,
              before: old ?? "—",
              after: fact.value,
            },
          ];
    });
    setReview({
      proposed,
      readFrom,
      merged,
      changes,
      version: saved?.version ?? 0,
      sourceDocumentId: readFrom ?? saved?.source?.documentId,
    });
    command.clear();
  }

  async function read() {
    const answer = await proposal.ask(
      "REQUIREMENTS",
      document ? { document } : { text },
    );
    if (!answer?.requirements) return;
    compare(answer.requirements, document?.documentId, latest.current);
    setReviewing(true);
  }

  // Confirming a document that says the same still records where it came from.
  const savable =
    review &&
    (review.changes.length > 0 ||
      review.sourceDocumentId !== requirements?.source?.documentId);

  const conflict = command.failure?.code === "VERSION_CONFLICT";

  function confirm() {
    if (!review) return;
    const { palletType, maxStackHeightMm, labelNote, rules } = review.merged;
    const { mixedLotsAllowed, partialDeliveryAllowed } = review.merged;
    const args = {
      customerId,
      expectedVersion: review.version,
      ...(palletType ? { palletType } : {}),
      ...(maxStackHeightMm === undefined ? {} : { maxStackHeightMm }),
      ...(mixedLotsAllowed === undefined ? {} : { mixedLotsAllowed }),
      ...(partialDeliveryAllowed === undefined
        ? {}
        : { partialDeliveryAllowed }),
      ...(review.merged.documents
        ? { documents: [...review.merged.documents] }
        : {}),
      ...(labelNote ? { labelNote } : {}),
      rules: [...rules],
      ...(review.sourceDocumentId
        ? {
            sourceDocumentId:
              review.sourceDocumentId as Id<"customerDocuments">,
          }
        : {}),
    };
    command.run(args, (requestId) => save({ ...args, requestId }), finish);
  }

  const readable = documents.filter((entry) => !entry.superseded);
  return (
    <>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!proposal.asking && !opening) void read();
        }}
      >
        {readable.length ? (
          <FormSelect
            label={t("source")}
            placeholder={t("pasted")}
            emptyLabel={t("pasted")}
            value={document ? documentId : ""}
            disabled={proposal.asking}
            onValueChange={(next) => setDocumentId(next)}
            options={[
              { value: "", label: t("pasted") },
              ...readable.map((entry) => ({
                value: entry.documentId,
                label: documentLabel(entry),
              })),
            ]}
          />
        ) : null}
        {opening ? (
          <LedgerPanelStatus state={{ kind: "LOADING" }} />
        ) : document ? null : (
          <FormField id={`${id}-text`} label={t("text")} hint={t("textHint")}>
            {(field) => (
              <Textarea
                {...field}
                rows={5}
                autoComplete="off"
                maxLength={MAX_SETUP_TEXT}
                placeholder={t("requirementsExample")}
                disabled={proposal.asking}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            )}
          </FormField>
        )}
        <ErrorNotice message={proposal.error ?? null} />
        <DialogFooter>
          <Button
            type="submit"
            pending={proposal.asking}
            pendingLabel={t(document ? "readingDocument" : "reading")}
            disabled={opening || (!document && !text.trim())}
          >
            <Sparkles aria-hidden="true" />
            {t("review")}
          </Button>
        </DialogFooter>
      </form>
      <ConfirmDialog
        open={reviewing && review !== undefined}
        onOpenChange={setReviewing}
        completionRef={reviewCompletion}
        size="md"
        title={t("reviewTitle")}
        description={t(
          review?.changes.length
            ? "reviewBody"
            : savable
              ? "sameWithSource"
              : "same",
        )}
        error={command.failure?.message}
        cancelLabel={t("changeText")}
        confirmLabel={t("confirm")}
        pendingLabel={common("saving")}
        pending={command.busy}
        confirmDisabled={!savable || conflict}
        onConfirm={confirm}
        testId="requirements-review"
      >
        {review?.changes.length ? (
          <ChangeList
            label={t("reviewTitle")}
            beforeLabel={t("before")}
            afterLabel={t("after")}
            changes={review.changes}
            className="max-h-[50dvh] overflow-auto"
          />
        ) : null}
        {conflict && review ? (
          <Notice
            tone="warning"
            title={t("readAgain")}
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                // The refusal can arrive before the version it is about.
                disabled={(requirements?.version ?? 0) === review.version}
                onClick={() =>
                  compare(review.proposed, review.readFrom, requirements)
                }
              >
                {words("compare")}
              </Button>
            }
          />
        ) : null}
      </ConfirmDialog>
    </>
  );
}
