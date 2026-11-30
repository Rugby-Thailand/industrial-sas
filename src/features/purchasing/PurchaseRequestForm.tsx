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
  settle,
  UnconfirmedNotice,
  useResendRefusal,
  useUnansweredRequests,
} from "./UnconfirmedCommand";
import {
  CURRENCIES,
  copyDraft,
  draftCommand,
  draftTotalMinor,
  emptyDraft,
  emptyLine,
  moneyText,
  readCommand,
  thrownCommand,
  type CommandResult,
  type DraftCommand,
  type LineDraft,
  type PurchaseDraft,
} from "./purchaseDraft";

type Failure = {
  readonly code: string;
  readonly field?: string;
  /** Refused when resent: the earlier change may still be recorded. */
  readonly resent?: true;
};
type Saved = {
  readonly ok: true;
  readonly id: string;
  readonly savedVersion: number;
  readonly submitFailure?: Failure;
};
type PersistResult = (Failure & { readonly ok: false }) | Saved;

const STEPS = ["create", "update", "submit"] as const;
type Step = (typeof STEPS)[number];
type StoredStep = {
  readonly key: string;
  readonly id: string;
  readonly step: Step;
  readonly args: Record<string, unknown>;
};
/** The request's three writes, by step. */
type Write = (step: Step, args: object) => Promise<unknown>;
/** What resending needs of the request's operation. */
type Recovery = {
  readonly pendingRequests: () => Readonly<Record<string, string>> | undefined;
  readonly resumeRequest: (key: string, id: string) => boolean;
};

/** Stored steps of one request (`undefined`: a new one), in sending order. */
function stepsOf(
  stored: Readonly<Record<string, string>>,
  record: string | undefined,
): StoredStep[] {
  return Object.entries(stored)
    .flatMap(([key, id]) => {
      try {
        const [step, args] = JSON.parse(key) as [unknown, unknown];
        return STEPS.includes(step as Step) && args && typeof args === "object"
          ? [{ key, id, step: step as Step, args: args as StoredStep["args"] }]
          : [];
      } catch {
        return [];
      }
    })
    .filter((stored) =>
      record === undefined
        ? stored.step === "create"
        : stored.step !== "create" && stored.args.purchaseRequestId === record,
    )
    .sort((a, b) => STEPS.indexOf(a.step) - STEPS.indexOf(b.step));
}

const stepKey = (step: Step, args: object) => JSON.stringify([step, args]);

/** True while storage still holds every step under the ID shown for it. */
function stillStored(recovery: Recovery, steps: readonly StoredStep[]) {
  const stored = recovery.pendingRequests();
  return steps.every(({ key, id }) => stored?.[key] === id);
}

/** The request's writes, each read through the authorization envelope. */
function useRequestWrites(): Write {
  const createDraft = useMutation(api.procurement.requests.createDraft);
  const updateDraft = useMutation(api.procurement.requests.updateDraft);
  const submitRequest = useMutation(api.procurement.requests.submit);
  return (step, args) =>
    (
      (step === "create"
        ? createDraft
        : step === "update"
          ? updateDraft
          : submitRequest) as unknown as (args: object) => Promise<unknown>
    )(args);
}

/**
 * Submit a saved draft. A refused or thrown submit leaves the draft saved:
 * the draft is still the result, with the submit's failure.
 */
async function submitSaved(
  saved: Saved,
  submit: () => Promise<CommandResult>,
): Promise<Saved> {
  const submitted = await submit().catch(thrownCommand);
  return submitted.ok ? saved : { ...saved, submitFailure: submitted };
}

/**
 * Resend unconfirmed steps exactly as they were sent, in order, each under
 * the ID still stored for it; a step another tab answered meanwhile is
 * skipped. A replayed create continues with its request's own steps.
 */
async function resendSteps(
  steps: readonly StoredStep[],
  initial: Saved,
  write: Write,
  recovery: Recovery,
): Promise<PersistResult> {
  let saved = initial;
  const send = async ({ id, args, step }: StoredStep) =>
    readCommand(await write(step, { requestId: id, ...args }));
  const queue = [...steps];
  for (let next = queue.shift(); next; next = queue.shift()) {
    if (!recovery.resumeRequest(next.key, next.id)) continue;
    const version = Number(next.args.expectedVersion);
    const stored = next;
    if (stored.step === "submit")
      return submitSaved({ ...saved, savedVersion: version }, () =>
        send(stored),
      );
    const answer = await send(stored);
    if (!answer.ok) return answer;
    saved =
      stored.step === "create"
        ? { ...saved, id: answer.id }
        : { ...saved, savedVersion: version + 1 };
    if (stored.step === "create")
      queue.push(...stepsOf(recovery.pendingRequests() ?? {}, answer.id));
  }
  return saved;
}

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

/**
 * The requester's unconfirmed steps on a request they can no longer edit,
 * such as a submission that committed before its answer was lost. Resending
 * replays them under their stored IDs, and the request shows the outcome.
 */
export function RequestRecovery({
  purchaseRequestId,
}: {
  readonly purchaseRequestId: string;
}) {
  const write = useRequestWrites();
  const scope = useMemberScope("purchase-request");
  const operation = useAsyncOperation({
    scope,
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  const [stored, refreshStored] = useUnansweredRequests(
    operation.pendingRequests,
  );
  const [failure, setFailure] = useState<Failure>();
  const refusal = useResendRefusal();
  const steps = stepsOf(stored, purchaseRequestId);
  const resend = () => {
    if (operation.busy) return;
    // Only under their stored IDs: another tab may have answered them.
    if (!stillStored(operation, steps)) return refreshStored();
    setFailure(undefined);
    const initial = {
      ok: true as const,
      id: purchaseRequestId,
      savedVersion: 0,
    };
    void operation.run(
      () =>
        settle(operation, () => resendSteps(steps, initial, write, operation)),
      (result) => setFailure(result.ok ? result.submitFailure : result),
    );
  };
  return (
    <>
      {steps.length > 0 ? (
        <UnconfirmedNotice
          className=""
          pending={operation.busy}
          onResend={resend}
          testId="purchase-request-unconfirmed"
        />
      ) : null}
      {failure ? (
        <Notice
          tone="warning"
          role="alert"
          {...refusal(failure.code)}
          testId="purchase-request-error"
        />
      ) : null}
    </>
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
  const write = useRequestWrites();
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
  // One store per member: a create's later steps belong to its request.
  const scope = useMemberScope("purchase-request");
  const operation = useAsyncOperation({
    scope,
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  // Steps this member sent for this request (or a new one) that never got
  // a definitive answer, perhaps before a reload. They are resent as sent;
  // nothing new is saved until they are answered.
  const [stored, refreshStored] = useUnansweredRequests(
    operation.pendingRequests,
  );
  const [resending, setResending] = useState(false);
  // A new save's own steps are pending while it runs; they are not unconfirmed.
  const unconfirmed =
    operation.busy && !resending
      ? []
      : stepsOf(stored, existing?.purchaseRequestId);
  const refusal = useResendRefusal();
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
  const locked =
    operation.busy || waitingForSavedDraft || unconfirmed.length > 0;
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
  // A refused resend's fields are not the ones on screen.
  const fieldError = (field: string) =>
    failure?.code === "FIELD_INVALID" &&
    failure.field === field &&
    !failure.resent
      ? t("fieldError")
      : undefined;

  async function save(
    event: FormEvent<HTMLFormElement> | null,
    submit: boolean,
    resend = false,
  ) {
    event?.preventDefault();
    if (operation.busy || waitingForSavedDraft) return;
    // Unconfirmed steps are resent exactly; nothing new goes before them.
    const recovering = unconfirmed.length > 0;
    if (resend !== recovering) return;
    let work: () => Promise<PersistResult>;
    if (resend) {
      const steps = unconfirmed;
      // Only under their stored IDs: another tab may have answered them.
      if (!stillStored(operation, steps)) return refreshStored();
      const initial = {
        ok: true as const,
        id: existing?.purchaseRequestId ?? "",
        savedVersion: liveVersion,
      };
      work = () => resendSteps(steps, initial, write, operation);
    } else {
      const command = draftCommand({ ...draft, destinationWarehouseId });
      if (!command.ok) {
        setFailure({ code: "FIELD_INVALID", field: command.field });
        return;
      }
      work = () => persist(command.value, submit);
    }
    setFailure(undefined);
    setResending(resend);
    // Each step keeps its request ID until it gets a definitive answer, even
    // across a reload: a resent create replays to the request it made.
    await operation.run(
      () => settle(operation, work),
      (result) => {
        const failed = result.ok ? result.submitFailure : result;
        setFailure(failed && resend ? { ...failed, resent: true } : failed);
        if (!result.ok) return;
        // A resend sent stored steps, not this form's edits: they stay
        // protected, even through completion.
        if (!resend) setDirty(false);
        setSavedVersion(result.savedVersion);
        // A resend whose steps another tab answered first created nothing here.
        if (mode === "create" && result.id) {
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
    setResending(false);
  }

  /** Save the draft, then optionally submit it: one write each, in order. */
  async function persist(
    command: DraftCommand,
    submit: boolean,
  ): Promise<PersistResult> {
    const send = async (step: Step, args: object) =>
      readCommand(
        await write(step, {
          requestId: operation.request(stepKey(step, args), "durable"),
          ...args,
        }),
      );
    let id: string;
    let version = draftVersion;
    if (existing === undefined) {
      const created = await send("create", command);
      if (!created.ok) return created;
      id = created.id;
    } else {
      id = existing.purchaseRequestId;
    }
    if (existing !== undefined && dirty) {
      const updated = await send("update", {
        purchaseRequestId: id,
        expectedVersion: version,
        ...command,
      });
      if (!updated.ok) return updated;
      version += 1;
    }
    const saved = { ok: true as const, id, savedVersion: version };
    if (!submit) return saved;
    return submitSaved(saved, () =>
      send("submit", { purchaseRequestId: id, expectedVersion: version }),
    );
  }

  // Cancel consumes the task and restores the real origin; a directly
  // opened form falls back to the Purchasing hub.
  function cancel() {
    returnFromTask(ROUTES.purchasing, router.replace);
  }

  const failureNotice =
    failure === undefined
      ? undefined
      : failure.resent
        ? refusal(failure.code)
        : { title: t(`errors.${failure.code}`) };

  return (
    <form
      onSubmit={(event) => void save(event, false)}
      noValidate
      className="min-w-0"
      data-testid="purchase-request-form"
    >
      {unconfirmed.length > 0 ? (
        <UnconfirmedNotice
          className="mb-4 max-w-4xl"
          pending={operation.busy}
          onResend={() => void save(null, false, true)}
          testId="purchase-request-unconfirmed"
        />
      ) : null}
      <fieldset disabled={locked} className="max-w-4xl min-w-0 space-y-4">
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
            disabled={locked}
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
              (failure?.code === "DESTINATION_UNAVAILABLE" && !failure.resent
                ? t("errors.DESTINATION_UNAVAILABLE")
                : undefined)
            }
            disabled={locked}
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

        {failureNotice ? (
          <Notice
            tone={failure?.resent ? "warning" : "danger"}
            role="alert"
            {...failureNotice}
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
          <Button type="submit" variant="outline" disabled={locked}>
            {operation.busy ? t("saving") : t("saveDraft")}
          </Button>
          <Button
            type="button"
            disabled={locked}
            onClick={() => void save(null, true)}
          >
            {t("submit")}
          </Button>
        </div>
      </StickyActionBar>
    </form>
  );
}
