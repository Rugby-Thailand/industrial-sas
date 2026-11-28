"use client";

import { useId, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useTranslations } from "next-intl";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { SelectControl } from "@/components/ui/SelectControl";
import {
  Dialog,
  type DialogCompletionHandle,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { CustomerPicker } from "@/features/customers/CustomerPicker";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { writeFailure } from "@/lib/convex/mutationOutcome";
import type { RefValue } from "@/lib/convex/clientRef";
import { ErrorNotice, Field, useOperation } from "../shared";
import {
  NUMBER_FIELDS,
  REQUIRED_FIELDS,
  DETAIL_FIELDS,
  TICKET_CODE_LIMITS,
  newTicket,
  hasInvalidQuantity,
  isComplete,
  toPayload,
  type TicketDraft,
  type TicketField,
} from "./ticketDraft";

type Record = RefValue<typeof fgRefs.listJobScans>["items"][number];
/** The saved values and version a correction is based on. */
type Snapshot = Pick<
  Record,
  TicketField | "storageFormat" | "version" | "customerId" | "customerName"
>;
export function jobScanCorrectionDraft(record: Snapshot): TicketDraft {
  const values: TicketDraft["values"] = {};
  for (const field of [...REQUIRED_FIELDS, ...DETAIL_FIELDS]) {
    const value = record[field];
    if (value !== undefined) values[field] = String(value);
  }
  const ticket = newTicket("MANUAL", values);
  if (record.storageFormat) ticket.storageFormat = record.storageFormat;
  else delete ticket.storageFormat;
  return ticket;
}

type MergeField = TicketField | "storageFormat" | "customerId";
type MergeInput = {
  readonly ticket: TicketDraft;
  readonly customerId: string;
};
const valueOf = (input: MergeInput, field: MergeField) =>
  field === "customerId"
    ? input.customerId
    : field === "storageFormat"
      ? (input.ticket.storageFormat ?? "")
      : (input.ticket.values[field] ?? "");

/**
 * Three-way comparison of a retained correction against a newer saved
 * version. Fields only one side changed merge automatically; a field both
 * sides changed differently is a collision that needs an explicit choice.
 */
export function mergeCorrection(
  base: MergeInput,
  mine: MergeInput,
  theirs: MergeInput,
) {
  const fields: MergeField[] = [
    ...REQUIRED_FIELDS,
    ...DETAIL_FIELDS,
    "storageFormat",
    "customerId",
  ];
  const collisions: { field: MergeField; saved: string; yours: string }[] = [];
  const merged: { [field in MergeField]?: string } = {};
  let automatic = 0;
  for (const field of fields) {
    const [b, m, s] = [base, mine, theirs].map((input) =>
      valueOf(input, field),
    ) as [string, string, string];
    if (m === b) {
      merged[field] = s;
      if (s !== b) automatic += 1;
    } else if (s === b || s === m) merged[field] = m;
    else collisions.push({ field, saved: s, yours: m });
  }
  return { merged, collisions, automatic };
}

export function JobScanRecordEditor({
  record,
  warehouseId,
  onClose,
  onSaveSuccess,
  onSaved = onClose,
}: {
  record: Record;
  warehouseId: string;
  onClose: () => void;
  onSaveSuccess?: () => void;
  onSaved?: () => void;
}) {
  const t = useTranslations("JobScan");
  const draftScope = useId();
  const completion = useRef<DialogCompletionHandle>(null);
  const closing = useRef(false);
  const op = useOperation(`${warehouseId}:ticket-correction:${record.id}`);
  const save = useMutation(fgRefs.updateJobScan);
  const [pendingCommand, setPendingCommand] =
    useState<Parameters<typeof save>[0]>();
  const [baseline, setBaseline] = useState<Snapshot>(record);
  const [ticket, setTicket] = useState(() => jobScanCorrectionDraft(record));
  const [customerId, setCustomerId] = useState(() => record.customerId ?? "");
  // A STALE_REVISION refusal proves a newer version before this editor sees it.
  const [conflict, setConflict] = useState(false);
  const dirty =
    JSON.stringify(ticket.values) !==
      JSON.stringify(jobScanCorrectionDraft(baseline).values) ||
    ticket.storageFormat !== baseline.storageFormat ||
    customerId !== (baseline.customerId ?? "");
  const guard = useNavigationDraft({
    foregroundScope: draftScope,
    dirty,
    pending: op.busy,
    discard: () => {
      setTicket(jobScanCorrectionDraft(record));
      setCustomerId(record.customerId ?? "");
      setPendingCommand(undefined);
    },
  });
  const history = useQuery(fgRefs.listJobScanCorrections, {
    warehouseId,
    jobScanId: record.id,
  });
  // The list row stops updating once the record leaves the visible page (for
  // example, another session maps it); this subscription still follows it.
  const live = history?.ok ? history.value?.current : undefined;
  const current: Snapshot =
    live && live.version > record.version ? live : record;
  const stale = conflict || current.version !== baseline.version;
  // A refusal can arrive before this editor sees the newer version.
  const awaitingCurrent = stale && current.version === baseline.version;
  const merge = mergeCorrection(
    {
      ticket: jobScanCorrectionDraft(baseline),
      customerId: baseline.customerId ?? "",
    },
    { ticket, customerId },
    {
      ticket: jobScanCorrectionDraft(current),
      customerId: current.customerId ?? "",
    },
  );
  // Choices answer one saved version: a newer concurrent write re-asks.
  const [choiceState, setChoiceState] = useState<{
    version: number;
    choices: { [field in MergeField]?: "saved" | "yours" };
  }>({ version: 0, choices: {} });
  const choices =
    choiceState.version === current.version ? choiceState.choices : {};
  const setChoices = (update: (previous: typeof choices) => typeof choices) =>
    setChoiceState({ version: current.version, choices: update(choices) });
  const unresolved = merge.collisions.filter(
    (collision) => !choices[collision.field],
  );
  function mergedInput(): MergeInput {
    const next = jobScanCorrectionDraft(current);
    let nextCustomer = current.customerId ?? "";
    const pick = (field: MergeField) => {
      const collision = merge.collisions.find((item) => item.field === field);
      return collision
        ? choices[field] === "yours"
          ? collision.yours
          : collision.saved
        : (merge.merged[field] ?? "");
    };
    for (const field of [...REQUIRED_FIELDS, ...DETAIL_FIELDS]) {
      const value = pick(field);
      if (value) next.values[field] = value;
      else delete next.values[field];
    }
    const format = pick("storageFormat");
    if (format)
      next.storageFormat = format as NonNullable<TicketDraft["storageFormat"]>;
    else delete next.storageFormat;
    nextCustomer = pick("customerId");
    return { ticket: { ...next, key: ticket.key }, customerId: nextCustomer };
  }
  const describe = (field: MergeField, value: string) =>
    field === "customerId"
      ? value === (current.customerId ?? "")
        ? (current.customerName ?? (value ? value : t("customerUnlinked")))
        : value
          ? t("mergeYourCustomer")
          : t("customerUnlinked")
      : field === "storageFormat"
        ? value
          ? t(`format.${value as "PALLET" | "BOX" | "OTHER"}`)
          : t("formatUnset")
        : value || t("mergeEmpty");
  const close = () => {
    if (op.busy || closing.current) return;
    closing.current = true;
    const reset = () => {
      closing.current = false;
    };
    // The shared owner guards this editor's draft and preserves its underlay.
    // Native Back can arrive after this own entry has already been consumed.
    if (!completion.current?.completeOwned?.(onClose, reset)) onClose();
  };
  async function commit(
    reviewed: {
      ticket: TicketDraft;
      customerId: string;
      baseline: Snapshot;
    } = { ticket, customerId, baseline },
  ) {
    const merging = reviewed.baseline !== baseline;
    if (
      op.busy ||
      (!pendingCommand &&
        ((stale && !merging) ||
          !isComplete(reviewed.ticket) ||
          hasInvalidQuantity(reviewed.ticket)))
    )
      return;
    const { source: _source, ...fields } = toPayload(reviewed.ticket);
    const baselineCustomerId = reviewed.baseline.customerId ?? "";
    const customerLink =
      reviewed.customerId === baselineCustomerId
        ? undefined
        : reviewed.customerId
          ? ({ action: "SET", customerId: reviewed.customerId } as const)
          : ({ action: "CLEAR" } as const);
    const args = {
      warehouseId,
      jobScanId: record.id,
      // A merged retry carries the latest version it was compared against.
      expectedVersion: reviewed.baseline.version,
      fields,
      ...(customerLink === undefined ? {} : { customerLink }),
    };
    const command = pendingCommand ?? {
      ...args,
      requestId: op.request(JSON.stringify(args), "ephemeral"),
    };
    // An accepted correction may advance the query before its response reaches
    // us. Only the immutable attempted command can recover that result safely.
    setPendingCommand(command);
    await op.run(
      async () => save(command),
      (outcome) => {
        setPendingCommand(undefined);
        const failure = writeFailure(outcome);
        if (failure) {
          if (failure.code === "STALE_REVISION") setConflict(true);
          throw failure;
        }
        op.clearRequests();
        guard.settle();
        onSaveSuccess?.();
        op.complete(() => {
          closing.current = true;
          completion.current?.complete(onSaved);
        });
      },
    );
  }
  function canSaveMerged() {
    const next = mergedInput();
    return isComplete(next.ticket) && !hasInvalidQuantity(next.ticket);
  }
  return (
    <Dialog
      draftScope={draftScope}
      completionRef={completion}
      backPending={op.busy}
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        size="lg"
        closeLabel={t("cancel")}
        showCloseButton={!op.busy}
      >
        <DialogHeader>
          <DialogTitle>{t("editRecordTitle")}</DialogTitle>
          <DialogDescription>{t("editRecordDescription")}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void commit();
          }}
          className="space-y-4"
        >
          {stale && !pendingCommand && (
            <div
              role="alert"
              className="space-y-3 rounded-lg border border-warning/40 bg-warning-surface p-3"
            >
              <p>{t("recordConflict")}</p>
              {awaitingCurrent ? (
                <p className="text-sm text-muted">{t("mergeWaiting")}</p>
              ) : (
                <>
                  <p className="text-sm">
                    {merge.collisions.length
                      ? t("mergeSummary", {
                          automatic: merge.automatic,
                          collisions: merge.collisions.length,
                        })
                      : t("mergeClean", { automatic: merge.automatic })}
                  </p>
                  {merge.collisions.map((collision) => (
                    <fieldset
                      key={collision.field}
                      className="space-y-1 text-sm"
                    >
                      <legend className="font-medium">
                        {t(collision.field)}
                      </legend>
                      {(["saved", "yours"] as const).map((side) => (
                        <label
                          key={side}
                          className="flex min-h-touch items-center gap-2 dense:min-h-control"
                        >
                          <input
                            type="radio"
                            name={`merge-${collision.field}`}
                            className="size-5 accent-primary"
                            checked={choices[collision.field] === side}
                            disabled={op.busy}
                            onChange={() =>
                              setChoices((current) => ({
                                ...current,
                                [collision.field]: side,
                              }))
                            }
                          />
                          <span>
                            {t(
                              side === "saved"
                                ? "mergeKeepSaved"
                                : "mergeKeepYours",
                              {
                                value: describe(
                                  collision.field,
                                  collision[side],
                                ),
                              },
                            )}
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      disabled={
                        op.busy || unresolved.length > 0 || !canSaveMerged()
                      }
                      onClick={() => {
                        const next = mergedInput();
                        const latest = current;
                        setBaseline(latest);
                        setTicket(next.ticket);
                        setCustomerId(next.customerId);
                        setConflict(false);
                        setChoices(() => ({}));
                        op.setError("");
                        void commit({ ...next, baseline: latest });
                      }}
                    >
                      {t("mergeSave")}
                    </Button>
                  </div>
                </>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={op.busy}
                onClick={() => {
                  setBaseline(current);
                  setTicket(jobScanCorrectionDraft(current));
                  setCustomerId(current.customerId ?? "");
                  setConflict(false);
                  setChoices(() => ({}));
                  op.setError("");
                }}
              >
                {t("reloadRecord")}
              </Button>
            </div>
          )}
          {pendingCommand && !op.busy && (
            <p role="status" className="text-sm text-muted">
              {t("correctionRecovery")}
            </p>
          )}
          <fieldset
            disabled={op.busy || Boolean(pendingCommand)}
            className="grid gap-3 sm:grid-cols-2"
          >
            {[...REQUIRED_FIELDS, ...DETAIL_FIELDS].map((field) => (
              <Field
                key={field}
                label={t(field)}
                value={ticket.values[field] ?? ""}
                required={REQUIRED_FIELDS.includes(
                  field as (typeof REQUIRED_FIELDS)[number],
                )}
                maxLength={
                  field in TICKET_CODE_LIMITS
                    ? TICKET_CODE_LIMITS[
                        field as keyof typeof TICKET_CODE_LIMITS
                      ]
                    : 500
                }
                type={NUMBER_FIELDS.has(field) ? "number" : "text"}
                {...(NUMBER_FIELDS.has(field) ? { min: 0, step: "any" } : {})}
                onChange={(value) =>
                  setTicket((current) => ({
                    ...current,
                    values: { ...current.values, [field]: value },
                  }))
                }
              />
            ))}
            <SelectControl
              label={t("storageFormat")}
              value={ticket.storageFormat ?? "UNSET"}
              onValueChange={(value) =>
                setTicket((current) => {
                  const next = { ...current };
                  if (value === "UNSET") delete next.storageFormat;
                  else
                    next.storageFormat = value as NonNullable<
                      TicketDraft["storageFormat"]
                    >;
                  return next;
                })
              }
              options={[
                { value: "UNSET", label: t("formatUnset") },
                ...(["PALLET", "BOX", "OTHER"] as const).map((value) => ({
                  value,
                  label: t(`format.${value}`),
                })),
              ]}
              placeholder={t("formatUnset")}
              emptyLabel={t("formatUnset")}
            />
            <CustomerPicker
              label={t("customerId")}
              value={customerId}
              onChange={setCustomerId}
              unlinkedLabel={t("customerUnlinked")}
              searchPlaceholder={t("customerSearch")}
              disabled={op.busy || Boolean(pendingCommand)}
              testId="job-scan-customer-picker"
            />
          </fieldset>
          <ErrorNotice message={op.error} />
          {history?.ok && history.value && history.value.items.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">
                {t("correctionHistory")}
              </summary>
              <ul className="mt-2 max-h-48 space-y-3 overflow-auto">
                {history.value.items.map((item) => (
                  <li key={item.id}>
                    <time dateTime={new Date(item.at).toISOString()}>
                      {new Date(item.at).toLocaleString()}
                    </time>
                    <ul>
                      {item.changes.map((change) => (
                        <li key={change.field}>
                          {t(change.field as (typeof REQUIRED_FIELDS)[number])}:{" "}
                          {String(change.from ?? "—")} →{" "}
                          {String(change.to ?? "—")}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
              {!history.value.complete && <p>{t("recentCorrections")}</p>}
            </details>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={op.busy}
              onClick={close}
            >
              {t("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                op.busy ||
                (!pendingCommand &&
                  (stale ||
                    !dirty ||
                    !isComplete(ticket) ||
                    hasInvalidQuantity(ticket)))
              }
            >
              {op.busy
                ? t("saving")
                : pendingCommand
                  ? t("retryCorrection")
                  : t("saveCorrection")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
