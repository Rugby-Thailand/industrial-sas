"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useContentBelow } from "@/components/shell/useContentBelow";
import { useMutation, useQuery } from "convex/react";
import { useFormatter, useTranslations } from "next-intl";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { SelectControl } from "@/components/ui/SelectControl";
import { FormField } from "@/components/ui/FormField";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { JobScanText } from "./JobScanText";
import {
  Dialog,
  type DialogCompletionHandle,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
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
import { written } from "../shared";

type Record = RefValue<typeof fgRefs.listJobScans>["items"][number];
function recordDraft(record: Record): TicketDraft {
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
}: {
  record: Record;
  warehouseId: string;
  onClose: () => void;
}) {
  const t = useTranslations("JobScan");
  const format = useFormatter();
  // Unit types are stored as codes; show them in the current language.
  const historyValue = (field: string, value: unknown) =>
    value === undefined || value === null || value === ""
      ? "—"
      : field === "storageFormat" &&
          (value === "PALLET" || value === "BOX" || value === "OTHER")
        ? t(`format.${value}`)
        : String(value);
  const title = useRef<HTMLHeadingElement>(null);
  const draftScope = useId();
  const formatId = useId();
  const saveDescriptionId = useId();
  const completion = useRef<DialogCompletionHandle>(null);
  const closing = useRef(false);
  const op = useOperation(`${warehouseId}:ticket-correction:${record.id}`);
  const save = useMutation(fgRefs.updateJobScan);
  const [pendingCommand, setPendingCommand] =
    useState<Parameters<typeof save>[0]>();
  const [baseline, setBaseline] = useState(record);
  const [ticket, setTicket] = useState(() => recordDraft(record));
  const dirty =
    JSON.stringify(ticket.values) !==
      JSON.stringify(recordDraft(baseline).values) ||
    ticket.storageFormat !== baseline.storageFormat;
  const guard = useNavigationDraft({
    foregroundScope: draftScope,
    dirty,
    pending: op.busy,
    discardDescription: t("discardCorrection", {
      jobNo: baseline.factoryOrder,
    }),
    discard: () => {
      setTicket(recordDraft(record));
      setPendingCommand(undefined);
    },
  });
  const history = useQuery(fgRefs.listJobScanCorrections, {
    warehouseId,
    jobScanId: record.id,
  });
  const stale = record.version !== baseline.version;
  const missingField = REQUIRED_FIELDS.find(
    (field) => !ticket.values[field]?.trim(),
  );
  const saveDescription = op.busy
    ? t("saving")
    : pendingCommand
      ? undefined
      : stale
        ? t("recordConflict")
        : missingField
          ? t("requiredTicketField", { field: t(missingField) })
          : hasInvalidQuantity(ticket)
            ? t("invalidQuantity")
            : !dirty
              ? t("noCorrectionChanges")
              : undefined;
  const close = () => {
    if (!op.busy && !closing.current)
      guard.requestTransition(() => {
        closing.current = true;
        completion.current?.complete(onClose);
      });
  };
  async function commit() {
    if (
      op.busy ||
      (!pendingCommand &&
        (stale || !isComplete(ticket) || hasInvalidQuantity(ticket)))
    )
      return;
    const { source: _source, ...fields } = toPayload(ticket);
    const args = {
      warehouseId,
      jobScanId: record.id,
      expectedVersion: baseline.version,
      fields,
    };
    const command = pendingCommand ?? {
      ...args,
      requestId: op.request(JSON.stringify(args)),
    };
    // An accepted correction may advance the query before its response reaches
    // us. Only the immutable attempted command can recover that result safely.
    setPendingCommand(command);
    await op.run(
      async () => save(command),
      (outcome) => {
        setPendingCommand(undefined);
        written(outcome);
        op.clearRequests();
        guard.settle();
        op.complete(() => {
          closing.current = true;
          completion.current?.complete(onClose);
        });
      },
    );
  }
  const renderField = (field: TicketField) => (
    <Field
      key={field}
      label={t(field)}
      value={ticket.values[field] ?? ""}
      required={REQUIRED_FIELDS.includes(
        field as (typeof REQUIRED_FIELDS)[number],
      )}
      maxLength={
        field in TICKET_CODE_LIMITS
          ? TICKET_CODE_LIMITS[field as keyof typeof TICKET_CODE_LIMITS]
          : 500
      }
      type={NUMBER_FIELDS.has(field) ? "number" : "text"}
      {...(field === "deliveryDate" || field === "manufacturingDate"
        ? { hint: t("dateAsPrintedHint") }
        : {})}
      {...(NUMBER_FIELDS.has(field) ? { min: 0, step: "any" } : {})}
      onChange={(value) =>
        setTicket((current) => ({
          ...current,
          values: { ...current.values, [field]: value },
        }))
      }
    />
  );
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
        className="flex flex-col overflow-hidden"
        closeLabel={t("cancel")}
        showCloseButton={!op.busy}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          title.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle
            ref={title}
            tabIndex={-1}
            className="w-fit max-w-full rounded focus-ring"
          >
            {t("editRecordTitle")}
          </DialogTitle>
          <p className="text-sm text-muted">
            {t("originalRecord")}{" "}
            <span className="font-mono font-semibold text-foreground slashed-zero">
              {baseline.factoryOrder}
            </span>
          </p>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void commit();
          }}
          className="flex min-h-0 flex-col gap-4"
        >
          <EditorScroll
            footer={
              <>
                {saveDescription && (
                  <p
                    id={saveDescriptionId}
                    role="status"
                    className="pb-2 text-sm text-muted"
                  >
                    {saveDescription}
                  </p>
                )}
                {/* Side-by-side on phones leaves more of the form visible. */}
                <DialogFooter className="grid shrink-0 grid-cols-2 border-t border-border bg-popover pt-4 sm:flex">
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
                    aria-describedby={
                      saveDescription ? saveDescriptionId : undefined
                    }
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
              </>
            }
          >
            <DialogDescription>
              <JobScanText>{t("editRecordDescription")}</JobScanText>
            </DialogDescription>
            <div className="space-y-1 text-sm">
              <dl>
                <dt className="text-xs text-muted">
                  {t(baseline.mapped ? "location" : "savedLocationLabel")}
                </dt>
                <dd className="flex flex-wrap items-center gap-2">
                  <span className="font-medium break-words">
                    {baseline.locationCode ?? baseline.locationText}
                  </span>
                  <StatusBadge
                    tone={baseline.mapped ? "success" : "warning"}
                    label={t(baseline.mapped ? "mapped" : "unmapped")}
                    icon={
                      <span className="block size-1.5 rounded-full bg-current" />
                    }
                  />
                </dd>
              </dl>
              <p className="text-xs text-muted">
                {format.dateTime(baseline.createdAt, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </p>
            </div>
            {stale && !pendingCommand && (
              <div role="alert" className="space-y-2">
                <p>{t("recordConflict")}</p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={op.busy}
                  onClick={() => {
                    setBaseline(record);
                    setTicket(recordDraft(record));
                    op.setError("");
                    op.clearRequests();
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
              {REQUIRED_FIELDS.map(renderField)}
              {DETAIL_FIELDS.filter((field) => NUMBER_FIELDS.has(field)).map(
                renderField,
              )}
              <FormField id={formatId} label={t("storageFormat")}>
                {(control) => (
                  <SelectControl
                    id={control.id}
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
                )}
              </FormField>
              {DETAIL_FIELDS.filter((field) => !NUMBER_FIELDS.has(field)).map(
                renderField,
              )}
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
                        {format.dateTime(item.at, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </time>
                      <ul>
                        {item.changes.map((change) => (
                          <li key={change.field}>
                            {t(
                              change.field as (typeof REQUIRED_FIELDS)[number],
                            )}
                            : {historyValue(change.field, change.from)} →{" "}
                            {historyValue(change.field, change.to)}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
                {!history.value.complete && <p>{t("recentCorrections")}</p>}
              </details>
            )}
          </EditorScroll>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Measure only while the dialog body is mounted; keep its footer stationary. */
function EditorScroll({
  children,
  footer,
}: {
  children: ReactNode;
  footer: ReactNode;
}) {
  const t = useTranslations("JobScan");
  const body = useRef<HTMLDivElement>(null);
  const more = useContentBelow(body, "input, [role=combobox], details");
  return (
    <>
      <div
        ref={body}
        className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-1 pb-2"
      >
        {children}
      </div>
      <div className="shrink-0">
        {more && (
          <p className="flex items-center justify-center gap-1 border-t border-border bg-popover py-1 text-xs text-muted">
            <ChevronDown aria-hidden="true" className="size-4" />
            {t("moreEditorFields")}
          </p>
        )}
        {footer}
      </div>
    </>
  );
}
