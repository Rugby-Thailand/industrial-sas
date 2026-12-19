"use client";

import { useId, useRef, useState } from "react";
import { useQuery } from "@/lib/convex/react";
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
import { useScanWrite } from "./scanWrite";
import {
  NUMBER_FIELDS,
  REQUIRED_FIELDS,
  DETAIL_FIELDS,
  TICKET_CODE_LIMITS,
  newTicket,
  hasInvalidQuantity,
  isUnreadableTicketDate,
  parseTicketQuantity,
  isComplete,
  toPayload,
  type TicketDraft,
  type TicketField,
} from "./ticketDraft";

type Record = RefValue<typeof fgRefs.listJobScans>["items"][number];
/** The saved values and version a correction is based on. */
type Snapshot = Pick<
  Record,
  TicketField | "storageFormat" | "version" | "customerId"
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
  const save = useScanWrite(fgRefs.updateJobScan, "editRecord");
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
  async function commit() {
    if (
      op.busy ||
      (!pendingCommand &&
        (stale || !isComplete(ticket) || hasInvalidQuantity(ticket)))
    )
      return;
    const { source: _source, ...fields } = toPayload(ticket);
    const baselineCustomerId = baseline.customerId ?? "";
    const customerLink =
      customerId === baselineCustomerId
        ? undefined
        : customerId
          ? ({ action: "SET", customerId } as const)
          : ({ action: "CLEAR" } as const);
    const args = {
      warehouseId,
      jobScanId: record.id,
      expectedVersion: baseline.version,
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
            <div role="alert" className="space-y-2">
              <p>{t("recordConflict")}</p>
              <Button
                type="button"
                variant="outline"
                disabled={op.busy}
                onClick={() => {
                  setBaseline(current);
                  setTicket(jobScanCorrectionDraft(current));
                  setCustomerId(current.customerId ?? "");
                  setConflict(false);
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
                inputMode={NUMBER_FIELDS.has(field) ? "decimal" : undefined}
                {...(NUMBER_FIELDS.has(field) &&
                ticket.values[field]?.trim() &&
                parseTicketQuantity(ticket.values[field]!.trim()) === undefined
                  ? { error: t("invalidQuantity") }
                  : {})}
                {...(isUnreadableTicketDate(
                  field,
                  ticket.values[field],
                  record.createdAt,
                )
                  ? { error: t("dateUnreadable") }
                  : {})}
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
