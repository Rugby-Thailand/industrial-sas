"use client";

import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
import { formatDecimal } from "../../../convex/model/procurement/money";
import {
  RECEIVER_EXCEPTION_REASONS,
  type ReceivingStatus,
} from "../../../convex/model/procurement/receiving";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { quantityUnitsAt } from "./OrdersQueue";
import { OrderCommand, type CommandTarget } from "./OrderCommand";

export type ReceivingDetail = NonNullable<
  Extract<
    FunctionReturnType<typeof api.procurement.receipts.get>,
    { ok: true }
  >["value"]
>;
type Line = ReceivingDetail["lines"][number];
type ReceiptEvent = ReceivingDetail["events"][number];
type ReceiptException = ReceivingDetail["exceptions"][number];
type Reason = (typeof RECEIVER_EXCEPTION_REASONS)[number];

const TONE: Readonly<Record<ReceivingStatus, BadgeTone>> = {
  AWAITING: "pending",
  PARTIAL: "warning",
  CLOSED: "success",
};

export function ReceivingBadge({
  status,
}: {
  readonly status: ReceivingStatus;
}) {
  const t = useTranslations("Purchasing.receiving");
  return <StatusBadge tone={TONE[status]} label={t(`status.${status}`)} />;
}

const amount = (units: number, line: Pick<Line, "quantityScale" | "unit">) =>
  `${formatDecimal(units, line.quantityScale)} ${line.unit}`;

/** Local `YYYY-MM-DD`. */
const localDate = (time: number) =>
  new Date(time - new Date(time).getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);

/** Typed text as units at the line's scale: empty is 0, unreadable is null. */
function unitsOrZero(text: string, scale: number): number | null {
  return text.trim() === "" ? 0 : quantityUnitsAt(text.trim(), scale, 0);
}

const textArea =
  "w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-ring";

/**
 * Receipt evidence of an issued order against its issued revision: line
 * balances, the append-only receipt history and review exceptions, with the
 * commands the member's grants allow. None of it moves stock.
 */
export function OrderReceiving({
  receiving,
  can,
}: {
  readonly receiving: ReceivingDetail;
  readonly can: {
    readonly record: boolean;
    readonly cancel: boolean;
    readonly resolve: boolean;
  };
}) {
  const t = useTranslations("Purchasing.receiving");
  const format = useFormatter();
  const id = useId();
  // Commands send the balance they were opened on: a renewed request from
  // the same observed balance is refused as stale.
  const target = {
    orderId: receiving.orderId,
    revision: receiving.issuedRevision,
    commandVersion: receiving.version,
  };
  const lineOf = (lineKey: string) =>
    receiving.lines.find((line) => line.lineKey === lineKey);
  const outstanding = receiving.lines.some((line) => line.outstandingUnits > 0);
  const at = (time: number) =>
    format.dateTime(time, { dateStyle: "medium", timeStyle: "short" });
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-3 rounded-lg border border-border bg-surface p-4 text-sm print:hidden"
      data-testid="purchase-order-receiving"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${id}-title`} className="font-semibold text-text">
          {t("title", { revision: receiving.issuedRevision })}
        </h2>
        <ReceivingBadge status={receiving.receivingStatus} />
      </div>
      {receiving.amendmentPending ? (
        <Notice tone="warning" title={t("amendmentPending")} />
      ) : null}
      <ul className="divide-y divide-border" aria-label={t("linesTitle")}>
        {receiving.lines.map((line) => (
          <li key={line.lineKey} className="space-y-1 py-2">
            <p className="wrap-anywhere text-text">
              <span className="font-mono text-muted">{line.lineKey}</span>{" "}
              {line.description}
            </p>
            <p className="text-xs text-muted tabular-nums">
              {t("lineBalance", {
                issued: amount(line.issuedUnits, line),
                accepted: amount(line.acceptedUnits, line),
                canceled: amount(line.canceledUnits, line),
                outstanding: amount(line.outstandingUnits, line),
              })}
            </p>
            {line.reductionPending ? (
              <p className="text-xs text-warning">{t("reductionPending")}</p>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <RecordReceiptAction
          target={target}
          receiving={receiving}
          available={can.record}
        />
        <CancelOutstandingAction
          target={target}
          receiving={receiving}
          available={can.cancel && outstanding && !receiving.amendmentPending}
        />
      </div>
      <h3 className="font-medium text-text">{t("historyTitle")}</h3>
      {receiving.events.length === 0 ? (
        <p className="text-muted">{t("historyEmpty")}</p>
      ) : (
        <ol className="space-y-2" data-testid="purchase-order-receipts">
          {receiving.events.map((event) => (
            <li
              key={event.eventId}
              className="space-y-1 rounded-md border border-border p-3"
            >
              <p className="font-medium text-text">
                {t(`kind.${event.kind}`, {
                  date: event.receivedOn ?? "—",
                  revision: event.issuedRevision,
                })}
              </p>
              {event.deliveryReference ? (
                <p className="text-xs text-text">
                  {t("deliveryReferenceShown", {
                    reference: event.deliveryReference,
                  })}
                </p>
              ) : null}
              <ul className="text-xs text-text tabular-nums">
                {event.lines.map((change) => {
                  const line = lineOf(change.lineKey);
                  return (
                    <li key={change.lineKey}>
                      {t(change.service ? "eventService" : "eventLine", {
                        lineKey: change.lineKey,
                        quantity: line
                          ? amount(change.units, line)
                          : String(change.units),
                      })}
                    </li>
                  );
                })}
              </ul>
              {event.kind === "CANCELLATION" ? (
                <p className="text-xs text-muted">
                  {t(event.stillNeeded ? "eventStillNeeded" : "eventNotNeeded")}
                </p>
              ) : null}
              {event.note ? (
                <p className="text-xs whitespace-pre-line text-muted">
                  {event.note}
                </p>
              ) : null}
              <p className="text-xs text-muted">
                {t("recordedBy", {
                  name: event.recordedBy.name,
                  at: at(event.recordedAt),
                })}
              </p>
              {event.kind === "RECEIPT" &&
              event.lines.some((line) => line.units > 0) ? (
                <CorrectReceiptAction
                  target={target}
                  receiving={receiving}
                  event={event}
                  available={can.record}
                />
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {receiving.exceptions.length > 0 ? (
        <>
          <h3 className="font-medium text-text">{t("exceptionsTitle")}</h3>
          <ul className="space-y-2" data-testid="purchase-order-exceptions">
            {receiving.exceptions.map((exception) => (
              <li
                key={exception.exceptionId}
                className="space-y-1 rounded-md border border-border p-3"
              >
                <ExceptionSummary
                  exception={exception}
                  line={lineOf(exception.lineKey)}
                />
                {exception.resolutionNote ? (
                  <p className="text-xs whitespace-pre-line text-muted">
                    {exception.resolutionNote}
                  </p>
                ) : null}
                <ResolveExceptionAction
                  target={target}
                  exception={exception}
                  available={
                    can.resolve &&
                    (exception.ownedByViewer ||
                      exception.takeoverAvailable === true) &&
                    exception.state === "OPEN"
                  }
                />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** One exception's state, owner and next action. */
export function ExceptionSummary({
  exception,
  line,
}: {
  readonly exception: Pick<
    ReceiptException,
    "lineKey" | "reason" | "units" | "state" | "owner" | "nextAction"
  >;
  readonly line:
    Pick<Line, "quantityScale" | "unit" | "description"> | undefined;
}) {
  const t = useTranslations("Purchasing.receiving");
  return (
    <>
      <p className="text-text">
        {t("exceptionLine", {
          lineKey: exception.lineKey,
          item: line?.description ?? "",
          quantity: line
            ? amount(exception.units, line)
            : String(exception.units),
          reason: t(`reason.${exception.reason}`),
        })}
      </p>
      <p className="text-xs text-muted">
        {t(`exceptionState.${exception.state}`)}
        {" · "}
        {t("owner", { name: exception.owner.name })}
        {" · "}
        {t(`exceptionNext.${exception.nextAction}`)}
      </p>
    </>
  );
}

/* Commands -------------------------------------------------------------- */

interface ReceiptLineForm {
  readonly accepted: string;
  readonly held: string;
  readonly reason: Reason | "";
  readonly serviceUnits: number | null;
}

function RecordReceiptAction({
  target,
  receiving,
  available,
}: {
  readonly target: CommandTarget;
  readonly receiving: ReceivingDetail;
  readonly available: boolean;
}) {
  const t = useTranslations("Purchasing.receiving");
  const common = useTranslations("Purchasing");
  const id = useId();
  const record = useMutation(api.procurement.receipts.record);
  // The lines the last command sent, to place a server refusal.
  const sentKeys = useRef<readonly string[]>([]);
  const blank = () => ({
    receivedOn: localDate(Date.now()),
    deliveryReference: "",
    separateDelivery: false,
    note: "",
    lines: Object.fromEntries(
      receiving.lines.map((line) => [
        line.lineKey,
        { accepted: "", held: "", reason: "", serviceUnits: null },
      ]),
    ) as Readonly<Record<string, ReceiptLineForm>>,
  });
  const [initial, setInitial] = useState(blank);
  const [form, setForm] = useState(initial);
  const reset = () => {
    const fresh = blank();
    setInitial(fresh);
    setForm(fresh);
  };
  const setLine = (lineKey: string, patch: Partial<ReceiptLineForm>) =>
    setForm({
      ...form,
      lines: {
        ...form.lines,
        [lineKey]: { ...form.lines[lineKey]!, ...patch },
      },
    });
  const failedKey = (failed: string | undefined) => {
    const index = /^lines\.(\d+)/u.exec(failed ?? "")?.[1];
    return index === undefined
      ? failed
      : `line:${sentKeys.current[Number(index)]}`;
  };
  return (
    <OrderCommand
      order={target}
      available={available}
      trigger={{ label: t("record") }}
      title={() => t("recordTitle", { number: receiving.number })}
      description={t("recordBody", { revision: receiving.issuedRevision })}
      confirmLabel={t("recordConfirm")}
      testId="purchase-order-receipt-dialog"
      reset={reset}
      resend={record}
      draft={{
        dirty: JSON.stringify(form) !== JSON.stringify(initial),
        discard: () => setForm(initial),
      }}
      send={(version, command, expectedIssuedRevision) => {
        const lines = [];
        for (const line of receiving.lines) {
          const row = form.lines[line.lineKey]!;
          const acceptedUnits =
            row.serviceUnits ?? unitsOrZero(row.accepted, line.quantityScale);
          const exceptionUnits = unitsOrZero(row.held, line.quantityScale);
          if (acceptedUnits === null || exceptionUnits === null)
            return { code: "FIELD_INVALID", field: `line:${line.lineKey}` };
          if (acceptedUnits === 0 && exceptionUnits === 0) continue;
          if (exceptionUnits > 0 !== (row.reason !== ""))
            return { code: "FIELD_INVALID", field: `line:${line.lineKey}` };
          lines.push({
            lineKey: line.lineKey,
            acceptedUnits,
            ...(row.serviceUnits === null ? {} : { service: true }),
            ...(row.reason === ""
              ? {}
              : { exceptionUnits, exceptionReason: row.reason }),
          });
        }
        if (lines.length === 0)
          return { code: "FIELD_INVALID", field: "lines" };
        sentKeys.current = lines.map((line) => line.lineKey);
        if (form.deliveryReference.trim() === "")
          return { code: "FIELD_INVALID", field: "deliveryReference" };
        const args = {
          orderId: target.orderId,
          expectedIssuedRevision,
          receivedOn: form.receivedOn,
          deliveryReference: form.deliveryReference,
          // A separate delivery is confirmed against the receipts shown;
          // an unanswered one is resent with this version, never rebuilt.
          ...(form.separateDelivery
            ? { separateDelivery: true, expectedVersion: version }
            : {}),
          ...(form.note.trim() === "" ? {} : { note: form.note }),
          lines,
        };
        return record(command(args));
      }}
    >
      {(failed, pending, code) => (
        <fieldset disabled={pending} className="space-y-3">
          <FormField
            id={`${id}-reference`}
            label={t("deliveryReference")}
            hint={t("deliveryReferenceHint")}
            required
            error={
              failedKey(failed) !== "deliveryReference"
                ? undefined
                : code === "DUPLICATE_DELIVERY"
                  ? t("duplicateDelivery")
                  : common("fieldError")
            }
          >
            {(props) => (
              <Input
                {...props}
                value={form.deliveryReference}
                maxLength={120}
                onChange={(event) =>
                  setForm({
                    ...form,
                    deliveryReference: event.target.value,
                    separateDelivery: false,
                  })
                }
              />
            )}
          </FormField>
          {/* Offered after the order refused the reference, and kept in view
              while checked so a later refusal cannot hide a confirmation
              the next send would carry. Editing the reference withdraws it. */}
          {code === "DUPLICATE_DELIVERY" || form.separateDelivery ? (
            <CheckboxField
              label={t("separateDelivery")}
              checked={form.separateDelivery}
              onChange={(event) =>
                setForm({ ...form, separateDelivery: event.target.checked })
              }
            />
          ) : null}
          <FormField
            id={`${id}-date`}
            label={t("receivedOn")}
            required
            error={
              failedKey(failed) === "receivedOn"
                ? common("fieldError")
                : undefined
            }
          >
            {(props) => (
              <Input
                {...props}
                type="date"
                value={form.receivedOn}
                onChange={(event) =>
                  setForm({ ...form, receivedOn: event.target.value })
                }
              />
            )}
          </FormField>
          {receiving.lines.map((line) => {
            const row = form.lines[line.lineKey]!;
            const error =
              failedKey(failed) === `line:${line.lineKey}` ||
              failedKey(failed) === "lines"
                ? common("fieldError")
                : undefined;
            return (
              <fieldset
                key={line.lineKey}
                className="grid gap-2 border-t border-border pt-3 sm:grid-cols-3"
              >
                <legend className="text-sm font-medium text-text">
                  {t("lineLegend", {
                    lineKey: line.lineKey,
                    item: line.description,
                    outstanding: amount(line.outstandingUnits, line),
                  })}
                </legend>
                <FormField
                  id={`${id}-${line.lineKey}-accepted`}
                  label={t("accepted", { lineKey: line.lineKey })}
                  error={error}
                >
                  {(props) => (
                    <Input
                      {...props}
                      inputMode="decimal"
                      disabled={row.serviceUnits !== null}
                      value={
                        row.serviceUnits !== null
                          ? formatDecimal(
                              row.serviceUnits,
                              line.quantityScale,
                            )
                          : row.accepted
                      }
                      onChange={(event) =>
                        setLine(line.lineKey, { accepted: event.target.value })
                      }
                    />
                  )}
                </FormField>
                <FormField
                  id={`${id}-${line.lineKey}-held`}
                  label={t("held", { lineKey: line.lineKey })}
                >
                  {(props) => (
                    <Input
                      {...props}
                      inputMode="decimal"
                      value={row.held}
                      onChange={(event) =>
                        setLine(line.lineKey, { held: event.target.value })
                      }
                    />
                  )}
                </FormField>
                <FormSelect
                  label={t("heldReason", { lineKey: line.lineKey })}
                  value={row.reason}
                  placeholder={t("chooseReason")}
                  emptyLabel={t("chooseReason")}
                  options={RECEIVER_EXCEPTION_REASONS.map((value) => ({
                    value,
                    label: t(`reason.${value}`),
                  }))}
                  onValueChange={(value) =>
                    setLine(line.lineKey, { reason: value as Reason })
                  }
                />
                <CheckboxField
                  className="sm:col-span-3"
                  label={t("service", { lineKey: line.lineKey })}
                  checked={row.serviceUnits !== null}
                  // A checked flag stays clearable once the balance is gone.
                  disabled={
                    line.outstandingUnits === 0 && row.serviceUnits === null
                  }
                  onChange={(event) =>
                    // Preserve the quantity the receiver selected across live updates.
                    setLine(line.lineKey, {
                      serviceUnits: event.target.checked
                        ? line.outstandingUnits
                        : null,
                    })
                  }
                />
              </fieldset>
            );
          })}
          <FormField id={`${id}-note`} label={t("note")}>
            {(props) => (
              <textarea
                {...props}
                value={form.note}
                rows={2}
                maxLength={1000}
                onChange={(event) =>
                  setForm({ ...form, note: event.target.value })
                }
                className={textArea}
              />
            )}
          </FormField>
        </fieldset>
      )}
    </OrderCommand>
  );
}

/** Signed quantity text ("-10", "5") as units, or null. */
function signedUnits(text: string, scale: number): number | null {
  const trimmed = text.trim();
  const negative = trimmed.startsWith("-");
  const units = quantityUnitsAt(negative ? trimmed.slice(1) : trimmed, scale);
  return units === null ? null : negative ? -units : units;
}

function CorrectReceiptAction({
  target,
  receiving,
  event,
  available,
}: {
  readonly target: CommandTarget;
  readonly receiving: ReceivingDetail;
  readonly event: ReceiptEvent;
  readonly available: boolean;
}) {
  const t = useTranslations("Purchasing.receiving");
  const common = useTranslations("Purchasing");
  const id = useId();
  const correct = useMutation(api.procurement.receipts.correct);
  const sentKeys = useRef<readonly string[]>([]);
  const lines = event.lines.flatMap((change) => {
    const line = receiving.lines.find((row) => row.lineKey === change.lineKey);
    return line && change.units > 0 ? [line] : [];
  });
  const blank = () => ({
    note: "",
    changes: Object.fromEntries(
      lines.map((line) => [line.lineKey, ""]),
    ) as Readonly<Record<string, string>>,
  });
  const [initial, setInitial] = useState(blank);
  const [form, setForm] = useState(initial);
  const reset = () => {
    const fresh = blank();
    setInitial(fresh);
    setForm(fresh);
  };
  const remaining = (lineKey: string) =>
    event.remaining?.find((row) => row.lineKey === lineKey)?.units ?? 0;
  const failedKey = (failed: string | undefined) => {
    const index = /^lines\.(\d+)/u.exec(failed ?? "")?.[1];
    return index === undefined
      ? failed
      : `line:${sentKeys.current[Number(index)]}`;
  };
  const date = event.receivedOn ?? "—";
  return (
    <OrderCommand
      order={target}
      scopeKey={event.eventId}
      available={available}
      trigger={{
        label: t("correct"),
        outline: true,
        ariaLabel: t("correctLabel", { date }),
      }}
      title={() => t("correctTitle", { date })}
      description={t("correctBody")}
      confirmLabel={t("correctConfirm")}
      testId="purchase-order-correct-dialog"
      reset={reset}
      resend={correct}
      draft={{
        dirty: JSON.stringify(form) !== JSON.stringify(initial),
        discard: () => setForm(initial),
      }}
      send={(expectedVersion, command, expectedIssuedRevision) => {
        const changes = [];
        for (const line of lines) {
          const text = form.changes[line.lineKey] ?? "";
          if (text.trim() === "") continue;
          const deltaUnits = signedUnits(text, line.quantityScale);
          if (deltaUnits === null)
            return { code: "FIELD_INVALID", field: `line:${line.lineKey}` };
          changes.push({ lineKey: line.lineKey, deltaUnits });
        }
        if (changes.length === 0)
          return {
            code: "FIELD_INVALID",
            field: `line:${lines[0]?.lineKey ?? ""}`,
          };
        sentKeys.current = changes.map((change) => change.lineKey);
        const args = {
          orderId: target.orderId,
          expectedIssuedRevision,
          expectedVersion,
          eventId: event.eventId,
          note: form.note,
          lines: changes,
        };
        return correct(command(args));
      }}
    >
      {(failed, pending) => (
        <fieldset disabled={pending} className="space-y-3">
          {lines.map((line) => (
            <FormField
              key={line.lineKey}
              id={`${id}-${line.lineKey}`}
              label={t("change", { lineKey: line.lineKey })}
              hint={t("changeHint", {
                remaining: amount(remaining(line.lineKey), line),
              })}
              error={
                failedKey(failed) === `line:${line.lineKey}`
                  ? common("fieldError")
                  : undefined
              }
            >
              {(props) => (
                <Input
                  {...props}
                  inputMode="decimal"
                  value={form.changes[line.lineKey] ?? ""}
                  onChange={(change) =>
                    setForm({
                      ...form,
                      changes: {
                        ...form.changes,
                        [line.lineKey]: change.target.value,
                      },
                    })
                  }
                />
              )}
            </FormField>
          ))}
          <FormField
            id={`${id}-note`}
            label={t("correctionNote")}
            required
            error={
              failedKey(failed) === "note" ? common("fieldError") : undefined
            }
          >
            {(props) => (
              <textarea
                {...props}
                value={form.note}
                rows={2}
                maxLength={1000}
                onChange={(change) =>
                  setForm({ ...form, note: change.target.value })
                }
                className={textArea}
              />
            )}
          </FormField>
        </fieldset>
      )}
    </OrderCommand>
  );
}

function CancelOutstandingAction({
  target,
  receiving,
  available,
}: {
  readonly target: CommandTarget;
  readonly receiving: ReceivingDetail;
  readonly available: boolean;
}) {
  const t = useTranslations("Purchasing.receiving");
  const common = useTranslations("Purchasing");
  const id = useId();
  const cancel = useMutation(api.procurement.receipts.cancelOutstanding);
  const sentKeys = useRef<readonly string[]>([]);
  const open = receiving.lines.filter((line) => line.outstandingUnits > 0);
  const blank = () => ({
    reason: "",
    stillNeeded: false,
    units: Object.fromEntries(
      open.map((line) => [
        line.lineKey,
        formatDecimal(line.outstandingUnits, line.quantityScale),
      ]),
    ) as Readonly<Record<string, string>>,
  });
  const [initial, setInitial] = useState(blank);
  const [form, setForm] = useState(initial);
  const reset = () => {
    const fresh = blank();
    setInitial(fresh);
    setForm(fresh);
  };
  const failedKey = (failed: string | undefined) => {
    const index = /^lines\.(\d+)/u.exec(failed ?? "")?.[1];
    return index === undefined
      ? failed
      : `line:${sentKeys.current[Number(index)]}`;
  };
  return (
    <OrderCommand
      order={target}
      available={available}
      tone="destructive"
      trigger={{ label: t("cancelOutstanding") }}
      title={() => t("cancelTitle", { number: receiving.number })}
      description={t("cancelBody")}
      confirmLabel={t("cancelConfirm")}
      testId="purchase-order-cancel-outstanding-dialog"
      reset={reset}
      resend={cancel}
      draft={{
        dirty: JSON.stringify(form) !== JSON.stringify(initial),
        discard: () => setForm(initial),
      }}
      send={(expectedVersion, command, expectedIssuedRevision) => {
        const lines = [];
        for (const line of open) {
          const units = unitsOrZero(
            form.units[line.lineKey] ?? "",
            line.quantityScale,
          );
          if (units === null)
            return { code: "FIELD_INVALID", field: `line:${line.lineKey}` };
          if (units > 0) lines.push({ lineKey: line.lineKey, units });
        }
        if (lines.length === 0)
          return {
            code: "FIELD_INVALID",
            field: `line:${open[0]?.lineKey ?? ""}`,
          };
        sentKeys.current = lines.map((line) => line.lineKey);
        const args = {
          orderId: target.orderId,
          expectedIssuedRevision,
          expectedVersion,
          reason: form.reason,
          stillNeeded: form.stillNeeded,
          lines,
        };
        return cancel(command(args));
      }}
    >
      {(failed, pending) => (
        <fieldset disabled={pending} className="space-y-3">
          {open.map((line) => (
            <FormField
              key={line.lineKey}
              id={`${id}-${line.lineKey}`}
              label={t("cancelUnits", {
                lineKey: line.lineKey,
                item: line.description,
              })}
              hint={t("outstanding", {
                quantity: amount(line.outstandingUnits, line),
              })}
              error={
                failedKey(failed) === `line:${line.lineKey}`
                  ? common("fieldError")
                  : undefined
              }
            >
              {(props) => (
                <Input
                  {...props}
                  inputMode="decimal"
                  value={form.units[line.lineKey] ?? ""}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      units: {
                        ...form.units,
                        [line.lineKey]: event.target.value,
                      },
                    })
                  }
                />
              )}
            </FormField>
          ))}
          <CheckboxField
            label={t("stillNeeded")}
            description={t("stillNeededHint")}
            checked={form.stillNeeded}
            onChange={(event) =>
              setForm({ ...form, stillNeeded: event.target.checked })
            }
          />
          <FormField
            id={`${id}-reason`}
            label={t("cancelReason")}
            required
            error={
              failedKey(failed) === "reason" ? common("fieldError") : undefined
            }
          >
            {(props) => (
              <textarea
                {...props}
                value={form.reason}
                rows={2}
                maxLength={1000}
                onChange={(event) =>
                  setForm({ ...form, reason: event.target.value })
                }
                className={textArea}
              />
            )}
          </FormField>
        </fieldset>
      )}
    </OrderCommand>
  );
}

function ResolveExceptionAction({
  target,
  exception,
  available,
}: {
  readonly target: CommandTarget;
  readonly exception: ReceiptException;
  readonly available: boolean;
}) {
  const t = useTranslations("Purchasing.receiving");
  const common = useTranslations("Purchasing");
  const id = useId();
  const resolve = useMutation(api.procurement.receipts.resolveException);
  const blank = () => ({
    // A held receipt is usually accepted once its amendment is issued.
    resolution: (exception.reason === "AMENDMENT_PENDING"
      ? "ACCEPT"
      : "RETURN") as "ACCEPT" | "RETURN",
    note: "",
  });
  const [initial, setInitial] = useState(blank);
  const [form, setForm] = useState(initial);
  const reset = () => {
    const fresh = blank();
    setInitial(fresh);
    setForm(fresh);
  };
  return (
    <OrderCommand
      order={target}
      scopeKey={exception.exceptionId}
      available={available}
      trigger={{
        label: t("resolve"),
        outline: true,
        ariaLabel: t("resolveLabel", { lineKey: exception.lineKey }),
      }}
      title={() => t("resolveTitle", { lineKey: exception.lineKey })}
      description={t("resolveBody")}
      confirmLabel={t("resolveConfirm")}
      testId="purchase-order-resolve-dialog"
      reset={reset}
      draft={{
        dirty: JSON.stringify(form) !== JSON.stringify(initial),
        discard: () => setForm(initial),
      }}
      send={(expectedVersion, command, expectedIssuedRevision) => {
        const args = {
          exceptionId: exception.exceptionId,
          expectedIssuedRevision,
          expectedVersion,
          resolution: form.resolution,
          note: form.note,
        };
        return resolve(command(args));
      }}
    >
      {(failed, pending) => (
        <fieldset disabled={pending} className="space-y-3">
          <FormSelect
            label={t("resolution")}
            required
            value={form.resolution}
            placeholder={t("resolution")}
            emptyLabel={t("resolution")}
            options={(["ACCEPT", "RETURN"] as const).map((value) => ({
              value,
              label: t(`resolutions.${value}`),
            }))}
            onValueChange={(value) =>
              setForm({ ...form, resolution: value as "ACCEPT" | "RETURN" })
            }
          />
          <FormField
            id={`${id}-note`}
            label={t("resolutionNote")}
            required
            error={failed === "note" ? common("fieldError") : undefined}
          >
            {(props) => (
              <textarea
                {...props}
                value={form.note}
                rows={2}
                maxLength={1000}
                onChange={(event) =>
                  setForm({ ...form, note: event.target.value })
                }
                className={textArea}
              />
            )}
          </FormField>
        </fieldset>
      )}
    </OrderCommand>
  );
}
