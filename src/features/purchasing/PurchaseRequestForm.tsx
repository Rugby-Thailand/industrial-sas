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
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { useRouter } from "@/i18n/navigation";
import { useQueryParams } from "@/lib/deepLink";
import { purchaseRequestPath, ROUTES } from "@/lib/navigation";
import { completeTask, returnFromTask } from "@/lib/taskNavigation";
import { PurchasingGate, useMemberScope } from "./PurchasingGate";
import { usePurchaseRequestPermissions } from "./requestPermissions";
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
  readonly reason?: string;
  readonly requestId?: string;
  /** Set on a refused submission, whose refusal names Submit (E3.4). */
  readonly submit?: true;
};
/** The request the steps reached, and a refused submission's failure. */
type Sent = {
  readonly ok: true;
  readonly id: string;
  readonly submitFailure?: Failure;
};
type Saved = Sent & { readonly savedVersion: number };
type Refused = Failure & { readonly ok: false };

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
async function submitSaved<S extends Sent>(
  saved: S,
  submit: () => Promise<CommandResult>,
): Promise<S> {
  const submitted = await submit().catch(thrownCommand);
  return submitted.ok
    ? saved
    : { ...saved, submitFailure: { ...submitted, submit: true } };
}

/**
 * Resend unconfirmed steps exactly as they were sent, in order, each under
 * the ID still stored for it; an unreadable store stops before sending
 * anything new. A replayed create continues with its request's own steps.
 */
async function resendSteps(
  steps: readonly StoredStep[],
  record: string,
  write: Write,
  recovery: Recovery,
): Promise<Sent | Refused> {
  let sent: Sent = { ok: true, id: record };
  const queue = [...steps];
  for (let next = queue.shift(); next; next = queue.shift()) {
    if (!recovery.resumeRequest(next.key, next.id)) break;
    const { id, args, step } = next;
    const send = async () =>
      readCommand(await write(step, { requestId: id, ...args }));
    if (step === "submit") return submitSaved(sent, send);
    const answer = await send();
    if (!answer.ok) return answer;
    if (step === "create") {
      sent = { ...sent, id: answer.id };
      queue.push(...stepsOf(recovery.pendingRequests() ?? {}, answer.id));
    }
  }
  return sent;
}

/**
 * The member's request writes and the unconfirmed steps of one request
 * (`undefined`: a new one). On the request's page it outlives the editor, so
 * a live update that makes the request read-only keeps a pending write
 * protected from Back, and its answer retires it at once. Only its notice
 * resends stored steps; the editor only sends what it shows.
 */
export function useRequestOwner(record: string | undefined) {
  const router = useRouter();
  const write = useRequestWrites();
  // One store per member and tab: a create's later steps belong to its request.
  const scope = useMemberScope("purchase-request");
  const operation = useAsyncOperation({
    scope,
    describeError: () => "UNKNOWN",
    navigation: "write",
    storage: "session",
  });
  const stored = useUnansweredRequests(operation.pendingRequests);
  const [resending, setResending] = useState(false);
  const [refused, setRefused] = useState<Failure>();
  const refusal = useResendRefusal();
  // A new save's own steps are pending while it runs; they are not unconfirmed.
  const unconfirmed =
    operation.busy && !resending ? [] : stepsOf(stored, record);
  /**
   * Run steps to their definitive answer, even across a reload: each keeps
   * its request ID until then, so a resent create replays to its request.
   */
  async function run<R extends Sent>(
    work: () => Promise<R | Refused>,
    onSuccess: (result: R | Refused) => void,
    resend = false,
  ) {
    setRefused(undefined);
    setResending(resend);
    await operation.run(() => settle(operation, work), onSuccess);
    setResending(false);
  }
  /**
   * Complete the new-request task with the request it made: consuming the
   * form's entry, so Back from the request returns to the form's origin.
   */
  const finish = (sent: Sent) =>
    operation.complete(() =>
      completeTask(
        purchaseRequestPath(sent.id, sent.submitFailure?.code),
        router.replace,
      ),
    );
  const resend = () => {
    if (operation.busy) return;
    const steps = unconfirmed;
    void run(
      () => resendSteps(steps, record ?? "", write, operation),
      (result) => {
        setRefused(result.ok ? result.submitFailure : result);
        // A resent create completes the new-request task like a save.
        if (record === undefined && result.ok && result.id) finish(result);
      },
      true,
    );
  };
  const notice = (className: string) => (
    <>
      {unconfirmed.length > 0 ? (
        <UnconfirmedNotice
          className={className}
          pending={operation.busy}
          onResend={resend}
          testId="purchase-request-unconfirmed"
        />
      ) : null}
      {refused ? (
        <Notice
          tone="warning"
          role="alert"
          className={className}
          {...refusal(refused.code)}
          testId="purchase-request-error"
        />
      ) : null}
    </>
  );
  return { operation, write, unconfirmed, run, finish, notice };
}
export type RequestOwner = ReturnType<typeof useRequestOwner>;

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
        {(permissions) => (
          <NewRequestAccessGate permissions={permissions} copyFrom={copyFrom} />
        )}
      </PurchasingGate>
    </>
  );
}

function NewRequestAccessGate({
  permissions,
  copyFrom,
}: {
  readonly permissions: readonly string[];
  readonly copyFrom: string | null;
}) {
  const t = useTranslations("Purchasing");
  const { canCreate } = usePurchaseRequestPermissions(permissions);
  if (!canCreate) {
    return (
      <Notice
        tone="muted"
        title={t("noAccessTitle")}
        body={t("noAccessBody")}
        testId="purchasing-create-denied"
      />
    );
  }
  return copyFrom ? (
    <CopiedRequestForm key={copyFrom} purchaseRequestId={copyFrom} />
  ) : (
    <NewRequestForm initial={emptyDraft()} />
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
      <NewRequestForm
        initial={request ? copyDraft(request) : emptyDraft()}
        prefill={request ? "source" : "none"}
      />
    </div>
  );
}

/** A new request's form, with its own writes. */
function NewRequestForm(props: {
  readonly initial: PurchaseDraft;
  readonly prefill?: string;
}) {
  const owner = useRequestOwner(undefined);
  return <RequestForm mode="create" owner={owner} {...props} />;
}

/**
 * The requester's editor of an existing draft or returned request. Its
 * writes belong to the request page's owner, which outlives it.
 */
export function PurchaseRequestEditor({
  owner,
  purchaseRequestId,
  version,
  initial,
  submitError,
  canUpdate = true,
  canSubmit = true,
}: {
  readonly owner: RequestOwner;
  readonly purchaseRequestId: string;
  readonly version: number;
  readonly initial: PurchaseDraft;
  readonly submitError: string | undefined;
  readonly canUpdate?: boolean;
  readonly canSubmit?: boolean;
}) {
  return (
    <RequestForm
      mode="edit"
      owner={owner}
      initial={initial}
      submitError={submitError}
      existing={{ purchaseRequestId, version }}
      canUpdate={canUpdate}
      canSubmit={canSubmit}
    />
  );
}

function RequestForm({
  mode,
  owner,
  initial,
  prefill,
  existing,
  submitError,
  canUpdate = true,
  canSubmit = true,
}: {
  readonly mode: "create" | "edit";
  readonly owner: RequestOwner;
  readonly submitError?: string | undefined;
  readonly initial: PurchaseDraft;
  /** Names where `initial` came from; a change replaces an untouched draft. */
  readonly prefill?: string;
  readonly existing?: {
    readonly purchaseRequestId: string;
    readonly version: number;
  };
  readonly canUpdate?: boolean;
  readonly canSubmit?: boolean;
}) {
  const t = useTranslations("Purchasing");
  const formatRefusal = useRefusalFormatter();
  const locale = useLocale();
  const router = useRouter();
  const idPrefix = useId();
  const { operation, unconfirmed } = owner;
  // Warehouses the requester's scope reaches; a single one is preselected.
  const destinations = useQuery(api.procurement.requests.destinations, {});
  const destinationChoices = destinations?.ok ? destinations.value.items : [];
  const [draft, setDraft] = useState(initial);
  // A prefilled warehouse the requester can no longer choose (inactive or
  // out of scope) is dropped, so the picker and the command agree.
  const reachable =
    destinations?.ok !== true ||
    destinationChoices.some(
      (choice) => choice.warehouseId === draft.destinationWarehouseId,
    );
  const destinationWarehouseId =
    (reachable ? draft.destinationWarehouseId : "") ||
    (destinationChoices.length === 1 ? destinationChoices[0]!.warehouseId : "");
  const [dirty, setDirty] = useState(false);
  const [draftVersion, setDraftVersion] = useState(existing?.version ?? 1);
  const [failure, setFailure] = useState<Failure | undefined>(() =>
    submitError === undefined ? undefined : { code: submitError },
  );
  // A create, still unanswered, whose ID storage refused: a reload could
  // not send it again.
  const [unsaved, setUnsaved] = useState(false);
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
  const fieldError = (field: string) =>
    failure?.code === "FIELD_INVALID" && failure.field === field
      ? t("fieldError")
      : undefined;

  /** Send what the form shows; unconfirmed steps go first, from their notice. */
  async function save(
    event: FormEvent<HTMLFormElement> | null,
    submit: boolean,
  ) {
    event?.preventDefault();
    if (operation.busy || waitingForSavedDraft || unconfirmed.length > 0)
      return;
    const command = draftCommand({ ...draft, destinationWarehouseId });
    if (!command.ok) {
      setFailure({ code: "FIELD_INVALID", field: command.field });
      return;
    }
    setFailure(undefined);
    await owner.run(
      () => persist(command.value, submit),
      (result) => {
        setUnsaved(false);
        setFailure(result.ok ? result.submitFailure : result);
        if (!result.ok) return;
        setDirty(false);
        setSavedVersion(result.savedVersion);
        if (mode === "create") owner.finish(result);
      },
    );
  }

  /** Save the draft, then optionally submit it: one write each, in order. */
  async function persist(
    command: DraftCommand,
    submit: boolean,
  ): Promise<Saved | Refused> {
    const send = async (step: Step, args: object) => {
      const key = stepKey(step, args);
      const requestId = operation.request(key, "durable");
      // Still sent: the warning says a reload could not resend it.
      if (step === "create" && operation.pendingRequests()?.[key] !== requestId)
        setUnsaved(true);
      return readCommand(await owner.write(step, { requestId, ...args }));
    };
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

  return (
    <form
      onSubmit={(event) => void save(event, false)}
      noValidate
      className="min-w-0"
      data-testid="purchase-request-form"
    >
      {owner.notice("mb-4 max-w-4xl")}
      {unsaved ? (
        <Notice
          tone="warning"
          role="status"
          className="mb-4 max-w-4xl"
          title={t("unsavedIdentity")}
          testId="purchase-request-unsaved"
        />
      ) : null}
      <fieldset
        disabled={locked || (mode === "edit" && !canUpdate)}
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
              (failure?.code === "DESTINATION_UNAVAILABLE"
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

        {failure ? (
          <Notice
            tone="danger"
            role="alert"
            title={
              failure.code === "DENIED" && failure.reason && failure.requestId
                ? formatRefusal({
                    reason: failure.reason,
                    requestId: failure.requestId,
                    actionLabel: failure.submit
                      ? t("submit")
                      : mode === "create"
                        ? t("newRequest")
                        : t("saveDraft"),
                    featureLabel: t("requestsFeature"),
                  })
                : t(`errors.${failure.code}`)
            }
            testId="purchase-request-error"
            action={
              mode === "edit" && failure.code === "VERSION_CONFLICT" ? (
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
          {mode === "create" || canUpdate ? (
            <Button type="submit" variant="outline" disabled={locked}>
              {operation.busy ? t("saving") : t("saveDraft")}
            </Button>
          ) : null}
          {mode === "create" || canSubmit ? (
            <Button
              type="button"
              disabled={locked}
              onClick={() => void save(null, true)}
            >
              {t("submit")}
            </Button>
          ) : null}
        </div>
      </StickyActionBar>
    </form>
  );
}
