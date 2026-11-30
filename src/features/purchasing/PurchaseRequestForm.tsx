"use client";

import { useMutation, useQuery } from "convex/react";
import { Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { api } from "../../../convex/_generated/api";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useRouter } from "@/i18n/navigation";
import { useQueryParams } from "@/lib/deepLink";
import { purchaseRequestPath, ROUTES } from "@/lib/navigation";
import { completeTask, returnFromTask } from "@/lib/taskNavigation";
import { PurchasingGate, useMemberScope } from "./PurchasingGate";
import {
  CURRENCIES,
  copyDraft,
  draftCommand,
  draftTotalMinor,
  emptyDraft,
  emptyLine,
  moneyText,
  readCommand,
  type CommandResult,
  type DraftCommand,
  type LineDraft,
  type PurchaseDraft,
} from "./purchaseDraft";

type Failure = { readonly code: string; readonly field?: string };
type PersistResult =
  | (Failure & { readonly ok: false })
  | {
      readonly ok: true;
      readonly id: string;
      readonly savedVersion: number;
      readonly submitFailure?: Failure;
    };

export function NewPurchaseRequest() {
  const t = useTranslations("Purchasing");
  // "Copy to new request" opens this form prefilled from that request.
  const copyFrom = useQueryParams().get("copyFrom");
  return (
    <>
      <PageHeader
        title={t("newTitle")}
        summary={t("newSummary")}
        breadcrumbs={[{ label: t("title"), href: ROUTES.purchasing }]}
      />
      <PurchasingGate requesterOnly>
        {copyFrom ? (
          <CopiedRequestForm key={copyFrom} purchaseRequestId={copyFrom} />
        ) : (
          <RequestForm mode="create" initial={emptyDraft()} />
        )}
      </PurchasingGate>
    </>
  );
}

/**
 * A new draft prefilled from one of the requester's own requests. Nothing
 * is saved until the requester saves or submits it; a request that is no
 * longer theirs to read leaves an empty form, and an untouched copy is
 * cleared when its source becomes unreachable. Edits stay protected.
 */
function CopiedRequestForm({
  purchaseRequestId,
}: {
  readonly purchaseRequestId: string;
}) {
  const t = useTranslations("Purchasing");
  const source = useQuery(api.procurement.requests.getMine, {
    purchaseRequestId,
  });
  if (source === undefined)
    return (
      <LedgerPanelStatus
        state={{ kind: "LOADING" }}
        label={t("loadingRequest")}
      />
    );
  const request = source.ok ? source.value?.request : undefined;
  return (
    <div className="space-y-4">
      <Notice
        tone={request ? "neutral" : "warning"}
        title={
          request
            ? t("copiedFrom", { number: request.number })
            : t("copyUnavailable")
        }
        testId="purchase-request-copy-source"
      />
      <RequestForm
        mode="create"
        initial={request ? copyDraft(request) : emptyDraft()}
        prefill={request ? "source" : "none"}
      />
    </div>
  );
}

/** The requester's editor of an existing draft or returned request. */
export function PurchaseRequestEditor({
  purchaseRequestId,
  version,
  initial,
  submitError,
}: {
  readonly purchaseRequestId: string;
  readonly version: number;
  readonly initial: PurchaseDraft;
  readonly submitError: string | undefined;
}) {
  return (
    <RequestForm
      mode="edit"
      initial={initial}
      submitError={submitError}
      existing={{ purchaseRequestId, version }}
    />
  );
}

function RequestForm({
  mode,
  initial,
  prefill,
  existing,
  submitError,
}: {
  readonly mode: "create" | "edit";
  readonly submitError?: string | undefined;
  readonly initial: PurchaseDraft;
  /** Names where `initial` came from; a change replaces an untouched draft. */
  readonly prefill?: string;
  readonly existing?: {
    readonly purchaseRequestId: string;
    readonly version: number;
  };
}) {
  const t = useTranslations("Purchasing");
  const locale = useLocale();
  const router = useRouter();
  const idPrefix = useId();
  const createDraft = useMutation(api.procurement.requests.createDraft);
  const updateDraft = useMutation(api.procurement.requests.updateDraft);
  const submitRequest = useMutation(api.procurement.requests.submit);
  // Warehouses the requester's scope reaches; a single one is preselected.
  const destinations = useQuery(api.procurement.requests.destinations, {});
  const destinationChoices = destinations?.ok ? destinations.value.items : [];
  const [draft, setDraft] = useState(initial);
  const destinationWarehouseId =
    draft.destinationWarehouseId ||
    (destinationChoices.length === 1 ? destinationChoices[0]!.warehouseId : "");
  const [dirty, setDirty] = useState(false);
  const [draftVersion, setDraftVersion] = useState(existing?.version ?? 1);
  const [failure, setFailure] = useState<Failure | undefined>(() =>
    submitError === undefined ? undefined : { code: submitError },
  );
  const scope = useMemberScope(
    `purchase-request-${mode}`,
    existing?.purchaseRequestId ?? "new",
  );
  const operation = useAsyncOperation({
    scope,
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  // A live refresh must not turn an old dirty draft into a write on the new version.
  const liveVersion = existing?.version ?? 1;
  const [savedVersion, setSavedVersion] = useState(draftVersion);
  if (
    !dirty &&
    !operation.busy &&
    liveVersion >= savedVersion &&
    liveVersion !== draftVersion
  ) {
    setDraft(initial);
    setDraftVersion(liveVersion);
  }
  const [appliedPrefill, setAppliedPrefill] = useState(prefill);
  if (prefill !== appliedPrefill && !dirty && !operation.busy) {
    setDraft(initial);
    setAppliedPrefill(prefill);
  }
  const waitingForSavedDraft = liveVersion < savedVersion;
  // `initial` follows the live record, so discarding also reloads it.
  const discard = () => {
    setDraft(initial);
    setDraftVersion(liveVersion);
    setDirty(false);
    setFailure(undefined);
  };
  useNavigationDraft({ dirty, pending: operation.busy, discard });

  const edit = (change: Partial<PurchaseDraft>) => {
    setDraft((previous) => ({ ...previous, ...change }));
    setDirty(true);
  };
  const editLine = (rowId: string, change: Partial<LineDraft>) =>
    edit({
      lines: draft.lines.map((line) =>
        line.rowId === rowId ? { ...line, ...change } : line,
      ),
    });
  const fieldError = (field: string) =>
    failure?.code === "FIELD_INVALID" && failure.field === field
      ? t("fieldError")
      : undefined;

  async function save(
    event: FormEvent<HTMLFormElement> | null,
    submit: boolean,
  ) {
    event?.preventDefault();
    if (operation.busy || waitingForSavedDraft) return;
    const command = draftCommand({ ...draft, destinationWarehouseId });
    if (!command.ok) {
      setFailure({ code: "FIELD_INVALID", field: command.field });
      return;
    }
    setFailure(undefined);
    // A retry of the same command reuses its request ID, even after a
    // reload: the create replays to the request it made, then its submit.
    const requestId = (step: string, args: unknown) =>
      operation.request(JSON.stringify([step, args]), "durable");
    await operation.run(
      () => persist(command.value, submit, requestId),
      (result) => {
        operation.clearRequests();
        if (!result.ok) {
          setFailure(result);
          return;
        }
        setDirty(false);
        setSavedVersion(result.savedVersion);
        setFailure(result.submitFailure);
        if (mode === "create") {
          // Completion consumes the form's entry: Back from the request
          // returns to wherever the form was opened from.
          operation.complete(() =>
            completeTask(
              purchaseRequestPath(result.id, result.submitFailure?.code),
              router.replace,
            ),
          );
        }
      },
    );
  }

  /** Save the draft, then optionally submit it: one write each, in order. */
  async function persist(
    command: DraftCommand,
    submit: boolean,
    requestId: (step: string, args: unknown) => string,
  ): Promise<PersistResult> {
    let id: string;
    let version = draftVersion;
    if (existing === undefined) {
      const created = readCommand(
        await createDraft({
          requestId: requestId("create", command),
          ...command,
        }),
      );
      if (!created.ok) return created;
      id = created.id;
    } else {
      id = existing.purchaseRequestId;
    }
    if (existing !== undefined && dirty) {
      const args = {
        purchaseRequestId: id,
        expectedVersion: version,
        ...command,
      };
      const updated = readCommand(
        await updateDraft({ requestId: requestId("update", args), ...args }),
      );
      if (!updated.ok) return updated;
      version += 1;
    }
    const saved = { ok: true as const, id, savedVersion: version };
    if (!submit) return saved;
    const args = { purchaseRequestId: id, expectedVersion: version };
    let submitted: CommandResult;
    try {
      submitted = readCommand(
        await submitRequest({ requestId: requestId("submit", args), ...args }),
      );
    } catch {
      submitted = { ok: false, code: "UNKNOWN" };
    }
    return submitted.ok ? saved : { ...saved, submitFailure: submitted };
  }

  // Cancel consumes the task and restores the real origin; a directly
  // opened form falls back to the Purchasing hub.
  function cancel() {
    returnFromTask(ROUTES.purchasing, router.replace);
  }

  const failureMessage =
    failure === undefined
      ? operation.error
        ? t("errors.UNKNOWN")
        : undefined
      : t(`errors.${failure.code}`);

  return (
    <form
      onSubmit={(event) => void save(event, false)}
      noValidate
      className="min-w-0"
      data-testid="purchase-request-form"
    >
      <fieldset
        disabled={operation.busy || waitingForSavedDraft}
        className="max-w-4xl min-w-0 space-y-4"
      >
        <div className="grid gap-4 rounded-lg border border-border bg-surface p-4 sm:grid-cols-2">
          <FormField
            id={`${idPrefix}-title`}
            label={t("fields.title")}
            required
            className="sm:col-span-2"
            error={fieldError("title")}
          >
            {(props) => (
              <Input
                {...props}
                value={draft.title}
                maxLength={200}
                onChange={(event) => edit({ title: event.target.value })}
              />
            )}
          </FormField>
          <FormField
            id={`${idPrefix}-department`}
            label={t("fields.department")}
            required
            error={fieldError("department")}
          >
            {(props) => (
              <Input
                {...props}
                value={draft.department}
                maxLength={64}
                onChange={(event) => edit({ department: event.target.value })}
              />
            )}
          </FormField>
          <FormField
            id={`${idPrefix}-category`}
            label={t("fields.category")}
            required
            error={fieldError("category")}
          >
            {(props) => (
              <Input
                {...props}
                value={draft.category}
                maxLength={64}
                onChange={(event) => edit({ category: event.target.value })}
              />
            )}
          </FormField>
          <FormSelect
            label={t("fields.currency")}
            value={draft.currency}
            options={CURRENCIES.map((code) => ({ value: code, label: code }))}
            onValueChange={(value) =>
              edit({ currency: value as PurchaseDraft["currency"] })
            }
            placeholder={t("fields.currency")}
            emptyLabel={t("fields.currency")}
            error={fieldError("currency")}
            disabled={operation.busy || waitingForSavedDraft}
          />
          <FormSelect
            label={t("fields.destination")}
            required
            value={destinationWarehouseId}
            options={destinationChoices.map((row) => ({
              value: row.warehouseId,
              label: `${row.code} · ${row.name}`,
            }))}
            onValueChange={(value) => edit({ destinationWarehouseId: value })}
            placeholder={t("chooseDestination")}
            emptyLabel={
              destinations === undefined
                ? t("loadingDestinations")
                : t("noDestinations")
            }
            error={
              fieldError("destinationWarehouseId") ??
              (failure?.code === "DESTINATION_UNAVAILABLE"
                ? t("errors.DESTINATION_UNAVAILABLE")
                : undefined)
            }
            disabled={operation.busy || waitingForSavedDraft}
            testId="purchase-request-destination"
          />
          <FormField
            id={`${idPrefix}-neededBy`}
            label={t("fields.neededBy")}
            error={fieldError("neededBy")}
          >
            {(props) => (
              <Input
                {...props}
                type="date"
                value={draft.neededBy}
                onChange={(event) => edit({ neededBy: event.target.value })}
              />
            )}
          </FormField>
          <FormField
            id={`${idPrefix}-notes`}
            label={t("fields.notes")}
            className="sm:col-span-2"
            error={fieldError("notes")}
          >
            {(props) => (
              <textarea
                {...props}
                value={draft.notes}
                rows={3}
                maxLength={2000}
                onChange={(event) => edit({ notes: event.target.value })}
                className="w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-ring"
              />
            )}
          </FormField>
        </div>

        <section
          aria-labelledby={`${idPrefix}-lines`}
          className="space-y-3 rounded-lg border border-border bg-surface p-4"
        >
          <h2
            id={`${idPrefix}-lines`}
            className="text-sm font-semibold text-text"
          >
            {t("lines")}
          </h2>
          {fieldError("lines") ? (
            <p className="text-xs text-danger">{fieldError("lines")}</p>
          ) : null}
          <ol className="space-y-3">
            {draft.lines.map((line, index) => {
              const number = index + 1;
              const id = `${idPrefix}-line-${line.rowId}`;
              return (
                <li
                  key={line.rowId}
                  aria-label={t("lineLabel", { number })}
                  className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-start"
                >
                  <FormField
                    id={`${id}-description`}
                    label={t("fields.description")}
                    required
                    error={fieldError(`lines.${index}.description`)}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        value={line.description}
                        maxLength={200}
                        onChange={(event) =>
                          editLine(line.rowId, {
                            description: event.target.value,
                          })
                        }
                      />
                    )}
                  </FormField>
                  <FormField
                    id={`${id}-quantity`}
                    label={t("fields.quantity")}
                    required
                    hint={t("quantityHint")}
                    error={fieldError(`lines.${index}.quantity`)}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        value={line.quantity}
                        inputMode="decimal"
                        onChange={(event) =>
                          editLine(line.rowId, { quantity: event.target.value })
                        }
                      />
                    )}
                  </FormField>
                  <FormField
                    id={`${id}-unit`}
                    label={t("fields.unit")}
                    required
                    error={fieldError(`lines.${index}.unit`)}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        value={line.unit}
                        maxLength={16}
                        onChange={(event) =>
                          editLine(line.rowId, { unit: event.target.value })
                        }
                      />
                    )}
                  </FormField>
                  <FormField
                    id={`${id}-unitPrice`}
                    label={t("fields.unitPrice")}
                    required
                    error={fieldError(`lines.${index}.unitPrice`)}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        value={line.unitPrice}
                        inputMode="decimal"
                        onChange={(event) =>
                          editLine(line.rowId, {
                            unitPrice: event.target.value,
                          })
                        }
                      />
                    )}
                  </FormField>
                  <IconButton
                    label={t("removeLine", { number })}
                    className="sm:mt-6"
                    disabled={draft.lines.length === 1}
                    onClick={() =>
                      edit({
                        lines: draft.lines.filter(
                          (row) => row.rowId !== line.rowId,
                        ),
                      })
                    }
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </IconButton>
                </li>
              );
            })}
          </ol>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => edit({ lines: [...draft.lines, emptyLine()] })}
            >
              <Plus aria-hidden="true" className="size-4" />
              {t("addLine")}
            </Button>
            <p className="text-sm text-text">
              {t("total")}:{" "}
              <span className="font-semibold tabular-nums">
                {moneyText(locale, draftTotalMinor(draft), draft.currency)}
              </span>
            </p>
          </div>
        </section>

        {failureMessage ? (
          <Notice
            tone="danger"
            role="alert"
            title={failureMessage}
            testId="purchase-request-error"
            action={
              mode === "edit" && failure?.code === "VERSION_CONFLICT" ? (
                <Button type="button" variant="outline" onClick={discard}>
                  {t("reload")}
                </Button>
              ) : null
            }
          />
        ) : null}
      </fieldset>
      <StickyActionBar className="border-t border-border px-3 py-3 md:px-4">
        <div className="flex max-w-4xl flex-wrap justify-end gap-2">
          {mode === "create" ? (
            <Button
              type="button"
              variant="outline"
              disabled={operation.busy || waitingForSavedDraft}
              onClick={cancel}
            >
              {t("cancel")}
            </Button>
          ) : null}
          <Button
            type="submit"
            variant="outline"
            disabled={operation.busy || waitingForSavedDraft}
          >
            {operation.busy ? t("saving") : t("saveDraft")}
          </Button>
          <Button
            type="button"
            disabled={operation.busy || waitingForSavedDraft}
            onClick={() => void save(null, true)}
          >
            {t("submit")}
          </Button>
        </div>
      </StickyActionBar>
    </form>
  );
}
