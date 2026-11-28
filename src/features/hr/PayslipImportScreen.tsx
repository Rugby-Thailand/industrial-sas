"use client";

import { useMutation, useQuery } from "convex/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import {
  useDraftGuard,
  usePendingGuard,
} from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import {
  CheckboxControl,
  CheckboxField,
} from "@/components/ui/CheckboxControl";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";
import {
  MAX_STAGED_IMPORT_ROWS,
  PAYSLIP_CSV_HEADER,
  PAYSLIP_LINE_ITEMS_HEADER,
  inspectPayslipSource,
  selectPayslipSource,
  stagedSourceBudget,
  type PayslipExclusion,
} from "../../../convex/model/hr/payslip";

import { formatBusinessDate } from "./format";
import {
  Facts,
  HrGate,
  HrInlineError,
  HrQueryState,
  SectionTitle,
  useHrBack,
  WriteFeedback,
} from "./HrShared";
import {
  nextPayslipChunk,
  payslipFilesByCode,
  preparePayslipImport,
  stagedPayslipFiles,
  type PreparedPayslipImport,
} from "./payslipImport";
import { PayslipAccessError } from "./payslipClient";
import { useHrWrite } from "./useHrWrite";
import { HrStackFirst, useHrCursorStack } from "./HrPagedList";

type Imports = Extract<RefValue<typeof hrRefs.payslipImports>, { ok: true }>;
type Batch = Imports["items"][number];
type StagedBatch = Batch & { build: NonNullable<Batch["build"]> };
/** The validated files plus the exact source the dry run and begin send. */
type Prepared = PreparedPayslipImport & {
  readonly source: ReturnType<typeof stagedSource>;
};
const stagedSource = (
  prepared: PreparedPayslipImport,
  from: string,
  to: string,
  sourceName: string,
) => ({
  from,
  to,
  sourceName: sourceName.trim(),
  csv: prepared.csv,
  ...(prepared.lineItemsCsv === undefined
    ? {}
    : { lineItemsCsv: prepared.lineItemsCsv }),
  documents: [...prepared.documents],
  exclusions: prepared.exclusions.map(({ rowNumber, reason }) => ({
    rowNumber,
    reason,
  })),
});
/** Templates carry the canonical headers only, never sample amounts. */
const template = (header: string) =>
  `data:text/csv;charset=utf-8,${encodeURIComponent(`${header}\n`)}`;
export function HrPayslipImportScreen() {
  const t = useTranslations("Hr.payslips");
  const back = useHrBack();
  return (
    <>
      <PageHeader
        title={t("importTitle")}
        summary={t("importSummary")}
        {...back}
      />
      <HrGate code={HR_CODES.admin}>
        <ImportContent />
      </HrGate>
    </>
  );
}
function ImportContent() {
  const t = useTranslations("Hr.payslips");
  const [cursors, , nav] = useHrCursorStack("payslip-imports");
  const cursor = cursors.at(-1);
  const outcome = useQuery(hrRefs.payslipImports, cursor ? { cursor } : {});
  return (
    <HrQueryState outcome={outcome}>
      {() =>
        outcome?.ok ? (
          outcome.value.ok ? (
            <div className="space-y-6">
              <ImportForm hashRequired={outcome.value.hashRequired} />
              <Panel className="space-y-4">
                <SectionTitle>{t("imports")}</SectionTitle>
                {outcome.value.items.length ? (
                  <ul className="space-y-4">
                    {outcome.value.items.map((batch) => (
                      <li key={batch.id}>
                        <ImportBatch batch={batch} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState title={t("noImports")} />
                )}
                <div className="flex flex-wrap gap-3">
                  <HrStackFirst nav={nav} guard={guardedNavigate} />
                  <Button
                    variant="outline"
                    disabled={!nav.canPrevious}
                    onClick={() => guardedNavigate(() => nav.previous())}
                  >
                    {t("previous")}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={outcome.value.isDone}
                    onClick={() => {
                      if (outcome.value.ok) {
                        const next = outcome.value.continueCursor;
                        guardedNavigate(() => nav.next(next));
                      }
                    }}
                  >
                    {t("next")}
                  </Button>
                </div>
              </Panel>
            </div>
          ) : outcome.value.code === "POLICY_NOT_ACTIVE" ? (
            <Notice tone="warning" title={t("gate")} body={t("gateHint")} />
          ) : (
            <HrInlineError code={outcome.value.code} />
          )
        ) : null
      }
    </HrQueryState>
  );
}
function ImportForm({ hashRequired }: { readonly hashRequired: boolean }) {
  const t = useTranslations("Hr.payslips");
  const id = useId();
  const begin = useMutation(hrRefs.beginPayslipImport);
  const write = useHrWrite("payslip-import-begin");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sourceName, setSource] = useState("");
  const [csv, setCsv] = useState<File | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [lineItemsFile, setLineItemsFile] = useState<File | null>(null);
  const [sourceRows, setSourceRows] = useState<
    ReturnType<typeof inspectPayslipSource>
  >([]);
  const [exclusions, setExclusions] = useState<readonly PayslipExclusion[]>([]);
  const [inspecting, setInspecting] = useState(false);
  const sourceRead = useRef(0);
  const [confirmed, setConfirmed] = useState(false);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const csvInput = useRef<HTMLInputElement>(null),
    pdfInput = useRef<HTMLInputElement>(null),
    lineItemsInput = useRef<HTMLInputElement>(null);
  const validation = useRef(0);
  const reset = () => {
    validation.current++;
    setFrom("");
    setTo("");
    setSource("");
    setCsv(null);
    setFiles([]);
    setLineItemsFile(null);
    sourceRead.current++;
    setSourceRows([]);
    setExclusions([]);
    setInspecting(false);
    setPrepared(null);
    setConfirmed(false);
    setError(null);
    setChecking(false);
    if (csvInput.current) csvInput.current.value = "";
    if (pdfInput.current) pdfInput.current.value = "";
    if (lineItemsInput.current) lineItemsInput.current.value = "";
  };
  const changed = () => {
    validation.current++;
    setPrepared(null);
    setError(null);
    setConfirmed(false);
    if (write.state.kind === "SAVED") write.reset();
  };
  const locked = write.locked || checking;
  const loadSource = async (file: File | null) => {
    const operation = ++sourceRead.current;
    setSourceRows([]);
    setExclusions([]);
    setInspecting(file !== null);
    if (!file) return;
    try {
      if (file.size > 150_000)
        throw new PayslipAccessError("PAYSLIP_SOURCE_INVALID");
      const text = await file.text();
      if (sourceRead.current !== operation) return;
      const rows = inspectPayslipSource(text, MAX_STAGED_IMPORT_ROWS);
      setSourceRows(rows);
      if (!rows.length)
        setError(
          selectPayslipSource(text, [], MAX_STAGED_IMPORT_ROWS).errors[0] ??
            "PAYSLIP_SOURCE_INVALID",
        );
    } catch {
      if (sourceRead.current === operation) setError("PAYSLIP_SOURCE_INVALID");
    } finally {
      if (sourceRead.current === operation) setInspecting(false);
    }
  };
  useDraftGuard(
    from !== "" ||
      to !== "" ||
      sourceName !== "" ||
      csv !== null ||
      lineItemsFile !== null ||
      files.length > 0,
    reset,
    write.pending,
  );
  usePendingGuard(checking);
  const validate = async () => {
    if (!csv || !from || !to || from > to || !sourceName.trim()) {
      setError("PAYSLIP_SOURCE_INVALID");
      return;
    }
    const operation = ++validation.current;
    setChecking(true);
    setError(null);
    try {
      const result = await preparePayslipImport(
        csv,
        files,
        from,
        to,
        exclusions,
        lineItemsFile,
      );
      const source = stagedSource(result, from, to, sourceName);
      // The same stored-byte budget the server check and begin apply.
      const budget = stagedSourceBudget(source);
      if (budget) throw new PayslipAccessError(budget);
      if (validation.current === operation) setPrepared({ ...result, source });
    } catch (error) {
      if (validation.current === operation)
        setError(
          error instanceof PayslipAccessError
            ? error.code
            : "PAYSLIP_SOURCE_INVALID",
        );
    } finally {
      if (validation.current === operation) setChecking(false);
    }
  };
  // The exact source the server dry-runs is the one `begin` stages.
  const source = prepared?.source ?? null;
  const check = useQuery(hrRefs.checkPayslipImport, source ?? "skip");
  const checked = check?.ok && check.value.ok ? check.value : null;
  const checkError =
    check === undefined
      ? null
      : !check.ok
        ? "DENIED"
        : check.value.ok
          ? null
          : check.value.code;
  const handoff = (value: unknown, files: PreparedPayslipImport["files"]) => {
    const id = (value as { documentId?: unknown }).documentId;
    if (typeof id === "string") stagedPayslipFiles.set(id, files);
  };
  const submit = async () => {
    if (!prepared || !source || !confirmed || !checked) {
      setError("PAYSLIP_SOURCE_INVALID");
      return;
    }
    const files = prepared.files;
    const result = await write.submit((requestId) =>
      begin({ requestId, sourceConfirmed: confirmed, ...source }),
    );
    if (result.kind === "SAVED") {
      handoff(result.value, files);
      reset();
    }
  };
  return (
    <Panel className="space-y-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        noValidate
        className="space-y-4"
      >
        <fieldset
          disabled={locked}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <FormField id={`${id}-source`} label={t("sourceName")} required>
            {(field) => (
              <Input
                {...field}
                value={sourceName}
                maxLength={120}
                onChange={(event) => {
                  changed();
                  setSource(event.target.value);
                }}
              />
            )}
          </FormField>
          {(["from", "to"] as const).map((field) => (
            <FormField
              key={field}
              id={`${id}-${field}`}
              label={t(field)}
              required
            >
              {(props) => (
                <Input
                  {...props}
                  type="date"
                  value={field === "from" ? from : to}
                  onChange={(event) => {
                    changed();
                    (field === "from" ? setFrom : setTo)(event.target.value);
                  }}
                />
              )}
            </FormField>
          ))}
          <FormField
            id={`${id}-csv`}
            label={t("csv")}
            hint={t("csvHint")}
            required
            className="sm:col-span-2 lg:col-span-3"
          >
            {(field) => (
              <Input
                {...field}
                ref={csvInput}
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => {
                  changed();
                  const file = event.target.files?.[0] ?? null;
                  setCsv(file);
                  void loadSource(file);
                }}
              />
            )}
          </FormField>
          <FormField
            id={`${id}-lines`}
            label={t("lineItemsCsv")}
            hint={t("lineItemsHint")}
            className="sm:col-span-2 lg:col-span-3"
          >
            {(field) => (
              <Input
                {...field}
                ref={lineItemsInput}
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => {
                  changed();
                  setLineItemsFile(event.target.files?.[0] ?? null);
                }}
              />
            )}
          </FormField>
          <FormField
            id={`${id}-pdfs`}
            label={t("pdfs")}
            hint={t("pdfHint")}
            required
            className="sm:col-span-2 lg:col-span-3"
          >
            {(field) => (
              <Input
                {...field}
                ref={pdfInput}
                type="file"
                accept=".pdf,application/pdf"
                multiple
                onChange={(event) => {
                  changed();
                  setFiles(Array.from(event.target.files ?? []));
                }}
              />
            )}
          </FormField>
        </fieldset>
        {inspecting ? (
          <p role="status" className="text-sm text-muted">
            {t("readingSourceRows")}
          </p>
        ) : null}
        {sourceRows.length ? (
          <fieldset disabled={locked} className="space-y-3">
            <legend className="text-sm font-semibold text-text">
              {t("sourceSelection")}
            </legend>
            <p className="text-sm text-muted">{t("sourceSelectionHint")}</p>
            <ul className="divide-y divide-border">
              {sourceRows.map((row) => {
                const exclusion = exclusions.find(
                  (value) => value.rowNumber === row.rowNumber,
                );
                return (
                  <li key={row.rowNumber} className="space-y-2 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <CheckboxField
                        label={t("includeSourceRow", {
                          row: row.rowNumber,
                          employee: row.employeeCode || t("unknownEmployee"),
                        })}
                        checked={!exclusion}
                        onChange={(event) => {
                          changed();
                          setExclusions(
                            event.target.checked
                              ? exclusions.filter(
                                  (value) => value.rowNumber !== row.rowNumber,
                                )
                              : [
                                  ...exclusions,
                                  { rowNumber: row.rowNumber, reason: "" },
                                ],
                          );
                        }}
                      />
                      <StatusBadge
                        tone={
                          !exclusion
                            ? row.valid
                              ? "muted"
                              : "danger"
                            : "warning"
                        }
                        label={t(
                          !exclusion
                            ? row.valid
                              ? "sourceFormatValid"
                              : "sourceRowInvalid"
                            : "sourceRowExcluded",
                        )}
                      />
                    </div>
                    {exclusion ? (
                      <FormField
                        id={`${id}-exclude-${row.rowNumber}`}
                        label={t("exclusionReason", { row: row.rowNumber })}
                        hint={t("exclusionReasonHint")}
                        required
                      >
                        {(field) => (
                          <Input
                            {...field}
                            value={exclusion.reason}
                            minLength={3}
                            maxLength={500}
                            onChange={(event) => {
                              changed();
                              setExclusions(
                                exclusions.map((value) =>
                                  value.rowNumber === row.rowNumber
                                    ? { ...value, reason: event.target.value }
                                    : value,
                                ),
                              );
                            }}
                          />
                        )}
                      </FormField>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <p className="text-sm text-text">
              {t("selectionCounts", {
                included: sourceRows.length - exclusions.length,
                excluded: exclusions.length,
              })}
            </p>
          </fieldset>
        ) : null}
        <code className="block overflow-x-auto rounded-md bg-raised p-3 text-xs text-muted">
          {PAYSLIP_CSV_HEADER}
        </code>
        <code className="block overflow-x-auto rounded-md bg-raised p-3 text-xs text-muted">
          {PAYSLIP_LINE_ITEMS_HEADER}
        </code>
        <p className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <a
            className="min-h-touch text-link underline"
            href={template(PAYSLIP_CSV_HEADER)}
            download="payslips-template.csv"
          >
            {t("csvTemplate")}
          </a>
          <a
            className="min-h-touch text-link underline"
            href={template(PAYSLIP_LINE_ITEMS_HEADER)}
            download="payslip-line-items-template.csv"
          >
            {t("lineItemsTemplate")}
          </a>
        </p>
        <Button
          type="button"
          variant="outline"
          disabled={locked || inspecting}
          onClick={() => void validate()}
        >
          {t("preview")}
        </Button>
        {error ? (
          <Notice
            tone="danger"
            role="alert"
            title={t(
              error === "CSV_HEADER_INVALID"
                ? "headerInvalid"
                : error === "CSV_ROW_LIMIT"
                  ? "rowLimitInvalid"
                  : error === "PAYSLIP_CSV_INVALID"
                    ? "amountsInvalid"
                    : error === "CSV_EXCLUSIONS_INVALID"
                      ? "exclusionsInvalid"
                      : error === "PAYSLIP_LINE_ITEMS_INVALID"
                        ? "lineItemsInvalid"
                        : error === "PAYSLIP_SOURCE_TOO_LARGE"
                          ? "sourceTooLarge"
                          : error === "PAYSLIP_DOCUMENT_MAPPING_INVALID" ||
                              error === "PAYSLIP_PDF_INVALID"
                            ? "filesInvalid"
                            : "sourceInvalid",
            )}
          />
        ) : null}
        {prepared ? (
          <div className="space-y-4">
            <p className="font-semibold text-text">
              {t("rows", { count: prepared.rows.length })}
            </p>
            <p className="text-sm text-muted">{t("verifiedFiles")}</p>
            <p className="text-xs break-all text-muted">
              {t("fingerprint")}: {prepared.sourceHash}
            </p>
            <SourceRows
              rows={prepared.rows.map((row) => ({
                employeeCode: row.code,
                employeeName: "",
                gross: row.gross,
                deductions: row.deductions,
                net: row.net,
                lineItemCount: prepared.lineItems.get(row.code)?.length ?? 0,
                sourceHash:
                  prepared.documents.find(
                    (document) => document.employeeCode === row.code,
                  )?.expectedHash ?? "",
              }))}
            />
            <ExcludedSourceRows exclusions={prepared.exclusions} />
            {checkError ? (
              <HrInlineError code={checkError} />
            ) : checked ? (
              <p className="text-sm text-text" data-testid="hr-payslip-checked">
                {t("serverChecked", {
                  count: checked.rowCount,
                  replacements: checked.replacements,
                  lineItemRows: checked.lineItemRows,
                })}
              </p>
            ) : (
              <p role="status" className="text-sm text-muted">
                {t("serverChecking")}
              </p>
            )}
            <label className="flex min-h-touch items-start gap-3 text-sm">
              <CheckboxControl
                checked={confirmed}
                disabled={write.locked}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              {t("confirmSource")}
            </label>
            <p className="text-xs text-muted">
              {hashRequired
                ? t("fingerprintRequired")
                : t("fingerprintOptional")}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button type="submit" disabled={locked || !confirmed || !checked}>
                {write.pending ? t("staging") : t("stage")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={write.locked}
                onClick={reset}
              >
                {t("reset")}
              </Button>
            </div>
          </div>
        ) : null}
        <WriteFeedback
          state={write.state}
          onRetry={() => {
            const files = prepared?.files;
            void write.retry().then((result) => {
              if (result.kind !== "SAVED") return;
              if (files) handoff(result.value, files);
              reset();
            });
          }}
        />
      </form>
    </Panel>
  );
}

function ImportBatch({ batch }: { readonly batch: Batch }) {
  const t = useTranslations("Hr.payslips");
  const locale = useLocale();
  const staged = batch.build ? (batch as StagedBatch) : null;
  const publishLegacy = useMutation(hrRefs.publishPayslips);
  const publishStaged = useMutation(hrRefs.publishStagedPayslips);
  const write = useHrWrite(
    staged
      ? `payslip-import-publish:${batch.id}`
      : `payslip-publish:${batch.id}`,
  );
  const [confirmed, setConfirmed] = useState(false);
  const [allRows, setAllRows] = useState(false);
  usePendingGuard(write.pending);
  const state = staged?.build.state;
  useEffect(() => {
    // The verified files are needed only until every PDF is attached.
    if (state === "READY" || batch.status === "PUBLISHED")
      stagedPayslipFiles.delete(batch.id);
  }, [batch.id, batch.status, state]);
  const totals = staged?.build.totals;
  return (
    <article className="space-y-4 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-semibold text-text">{batch.sourceName}</h3>
        <StatusBadge
          tone={batch.status === "PUBLISHED" ? "success" : "pending"}
          label={
            batch.status === "STAGED" &&
            (state === "UPLOADING" || state === "DISCARDING")
              ? t(state === "UPLOADING" ? "uploadingState" : "discardingState")
              : t(batch.status)
          }
        />
      </div>
      <Facts
        dense
        items={[
          {
            label: t("period"),
            value: `${formatBusinessDate(batch.from, locale)} – ${formatBusinessDate(batch.to, locale)}`,
          },
          {
            label: t("rows", { count: batch.rowCount }),
            value: batch.rowCount,
          },
        ]}
      />
      <p className="text-xs break-all text-muted">
        {t("fingerprint")}: {batch.sourceHash}
      </p>
      <details>
        <summary className="min-h-touch cursor-pointer text-sm text-link">
          {t("review")}
        </summary>
        {allRows ? (
          <AllImportRows importId={batch.id} totals={totals} />
        ) : (
          <SourceRows rows={batch.rows} totals={totals} />
        )}
        {batch.rowsTruncated && !allRows ? (
          <div className="space-y-2">
            <p className="text-sm text-muted">
              {t("rowsPreview", {
                shown: batch.rows.length,
                total: batch.rowCount,
              })}
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() => setAllRows(true)}
            >
              {t("allRows")}
            </Button>
          </div>
        ) : null}
        <ExcludedSourceRows exclusions={batch.exclusions ?? []} />
      </details>
      {staged && (state === "UPLOADING" || state === "DISCARDING") ? (
        <StagedUpload batch={staged} />
      ) : batch.status === "STAGED" ? (
        <div className="space-y-3">
          <label className="flex min-h-touch items-start gap-3 text-sm">
            <CheckboxControl
              checked={confirmed}
              disabled={write.locked}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            {t("replacementConfirmed")}
          </label>
          <div className="flex flex-wrap gap-3">
            <Button
              disabled={write.locked || !confirmed}
              onClick={() =>
                void write.submit((requestId) =>
                  (staged ? publishStaged : publishLegacy)({
                    requestId,
                    importId: batch.id,
                    replacementConfirmed: confirmed,
                  }),
                )
              }
            >
              {t("publish")}
            </Button>
            {staged ? (
              <DiscardStaged batch={staged} disabled={write.locked} />
            ) : null}
          </div>
        </div>
      ) : null}
      <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
    </article>
  );
}

/**
 * The visible failure of one staged step, or null when it was applied or
 * another delivery already applied it (a stale step; the subscription moves
 * on). A refused command envelope is a denial, never a silent stop.
 */
function stepFailure(outcome: unknown): string | null {
  const envelope = outcome as
    | { ok?: boolean; value?: { written?: boolean; error?: { code?: string } } }
    | undefined;
  if (!envelope?.ok) return "PAYSLIP_STEP_DENIED";
  const answer = envelope.value;
  if (answer?.written === true) return null;
  const code = answer?.error?.code;
  return code === "PAYSLIP_IMPORT_STEP_STALE"
    ? null
    : (code ?? "PAYSLIP_STEP_UNCERTAIN");
}

/** Start removing unpublished staging; `StagedUpload` drives the rest. */
function DiscardStaged({
  batch,
  disabled,
}: {
  readonly batch: StagedBatch;
  readonly disabled?: boolean;
}) {
  const t = useTranslations("Hr.payslips");
  const discard = useMutation(hrRefs.discardPayslipImport);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  usePendingGuard(sending);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={disabled || sending}
        onClick={() => {
          setSending(true);
          setError(null);
          void discard({
            requestId: crypto.randomUUID(),
            importId: batch.id,
            step: batch.build.step,
          })
            .then((outcome) => {
              const failure = stepFailure(outcome);
              setError(failure);
              // The staged PDFs are no longer needed in this tab.
              if (failure === null) stagedPayslipFiles.delete(batch.id);
            })
            .catch(() => setError("PAYSLIP_STEP_UNCERTAIN"))
            .finally(() => setSending(false));
        }}
      >
        {t("discard")}
      </Button>
      {error ? <HrInlineError code={error} /> : null}
    </>
  );
}

/**
 * Upload (or discard) a staged import one server step at a time. Each step is
 * applied exactly once, so retries and other tabs are safe; the subscription
 * shows the current step and the rows still missing a PDF. Files live only in
 * this tab: after a reload, choosing the same PDFs again resumes the upload.
 */
function StagedUpload({ batch }: { readonly batch: StagedBatch }) {
  const t = useTranslations("Hr.payslips");
  const id = useId();
  const progress = useQuery(hrRefs.payslipImportProgress, {
    importId: batch.id,
  });
  const attach = useMutation(hrRefs.attachPayslipDocuments);
  const discard = useMutation(hrRefs.discardPayslipImport);
  const [chosen, setChosen] = useState<ReadonlyMap<string, File> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [pick, setPick] = useState(0);
  const sent = useRef<string | null>(null);
  const files = chosen ?? stagedPayslipFiles.get(batch.id) ?? null;
  const value = progress?.ok && progress.value.ok ? progress.value : null;
  const discarding = batch.build.state === "DISCARDING";
  usePendingGuard(sending);
  const drive = async (force: boolean) => {
    if (!value || (error !== null && !force)) return;
    const key = `${value.state}:${value.step}`;
    if (!force && sent.current === key) return;
    if (value.state === "UPLOADING" && !files) return;
    if (value.state !== "UPLOADING" && value.state !== "DISCARDING") return;
    sent.current = key;
    setSending(true);
    try {
      const outcome =
        value.state === "DISCARDING"
          ? await discard({
              requestId: crypto.randomUUID(),
              importId: batch.id,
              step: value.step,
            })
          : await attach({
              requestId: crypto.randomUUID(),
              importId: batch.id,
              step: value.step,
              documents: await nextPayslipChunk(value.missing, files!),
            });
      setError(stepFailure(outcome));
      if (value.state === "DISCARDING") {
        // Discarded staging never needs these PDFs again.
        stagedPayslipFiles.delete(batch.id);
        setChosen(null);
      }
    } catch (failure) {
      if (failure instanceof PayslipAccessError) {
        // Files that do not match their validated fingerprints are dropped;
        // the picker returns so the right PDFs can be chosen.
        setError(failure.code);
        stagedPayslipFiles.delete(batch.id);
        setChosen(null);
        setPick((count) => count + 1);
      } else {
        // A lost answer: Continue re-reads progress and resends the step,
        // which the server applies at most once.
        setError("PAYSLIP_STEP_UNCERTAIN");
      }
    } finally {
      setSending(false);
    }
  };
  useEffect(() => {
    // Drive outside the render commit; the step key prevents a resend.
    const timer = setTimeout(() => void drive(false));
    return () => clearTimeout(timer);
  });
  return (
    <section className="space-y-3" data-testid="hr-payslip-staged-upload">
      <p role="status" className="text-sm text-text">
        {discarding
          ? t("discardProgress")
          : t("uploadProgress", {
              attached: batch.build.attached,
              total: batch.rowCount,
            })}
      </p>
      {!discarding && !files ? (
        <FormField
          id={`${id}-resume`}
          label={t("resumePdfs")}
          hint={t("resumeHint")}
        >
          {(field) => (
            <Input
              {...field}
              key={pick}
              type="file"
              accept=".pdf,application/pdf"
              multiple
              onChange={(event) => {
                setError(null);
                sent.current = null;
                setChosen(
                  payslipFilesByCode(Array.from(event.target.files ?? [])),
                );
              }}
            />
          )}
        </FormField>
      ) : null}
      {error ? <HrInlineError code={error} /> : null}
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={sending || (!discarding && !files)}
          onClick={() => {
            setError(null);
            void drive(true);
          }}
        >
          {t("uploadContinue")}
        </Button>
        {!discarding ? (
          <DiscardStaged batch={batch} disabled={sending} />
        ) : null}
      </div>
    </section>
  );
}

/** Every row of a staged import, one server page at a time. */
function AllImportRows({
  importId,
  totals,
}: {
  readonly importId: string;
  readonly totals: StagedBatch["build"]["totals"] | undefined;
}) {
  const t = useTranslations("Hr.payslips");
  const [cursors, setCursors] = useState<readonly string[]>([]);
  const cursor = cursors.at(-1);
  const page = useQuery(
    hrRefs.payslipImportRows,
    cursor ? { importId, cursor } : { importId },
  );
  const value = page?.ok && page.value.ok ? page.value : null;
  if (!value)
    return (
      <p role="status" className="text-sm text-muted">
        {t("readingSourceRows")}
      </p>
    );
  return (
    <div className="space-y-3">
      <SourceRows rows={value.items} totals={totals} />
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={!cursors.length}
          onClick={() => setCursors(cursors.slice(0, -1))}
        >
          {t("previous")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={value.isDone}
          onClick={() => setCursors([...cursors, value.continueCursor])}
        >
          {t("next")}
        </Button>
      </div>
    </div>
  );
}
function ExcludedSourceRows({
  exclusions,
}: {
  readonly exclusions: readonly {
    rowNumber: number;
    employeeCode: string;
    reason: string;
  }[];
}) {
  const t = useTranslations("Hr.payslips");
  if (!exclusions.length) return null;
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-semibold text-text">
        {t("excludedSourceRows")}
      </h4>
      <ul className="divide-y divide-border">
        {exclusions.map((row) => (
          <li key={row.rowNumber} className="py-2">
            <p className="text-sm font-medium text-text">
              {t("excludedRowLabel", {
                row: row.rowNumber,
                employee: row.employeeCode || t("unknownEmployee"),
              })}
            </p>
            <p className="text-sm wrap-anywhere whitespace-pre-wrap text-muted">
              {row.reason}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
function SourceRows({
  rows,
  totals: wholeBatch,
}: {
  readonly rows: readonly {
    employeeCode: string;
    employeeName: string;
    gross: number;
    deductions: number;
    net: number;
    sourceHash: string;
    lineItemCount?: number;
  }[];
  /** Totals of the whole batch when `rows` is only part of it. */
  readonly totals?:
    { gross: number; deductions: number; net: number } | undefined;
}) {
  const t = useTranslations("Hr.payslips");
  const locale = useLocale();
  const money = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "THB",
  });
  const lines = rows.some((row) => (row.lineItemCount ?? 0) > 0);
  const totals =
    wholeBatch ??
    rows.reduce(
      (sum, row) => ({
        gross: sum.gross + row.gross,
        deductions: sum.deductions + row.deductions,
        net: sum.net + row.net,
      }),
      { gross: 0, deductions: 0, net: 0 },
    );
  return (
    <div className="space-y-3">
      <TableScroller label={t("review")}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("employee")}</TableHead>
              <TableHead className="text-right">{t("gross")}</TableHead>
              <TableHead className="text-right">{t("deductions")}</TableHead>
              <TableHead className="text-right">{t("net")}</TableHead>
              {lines ? (
                <TableHead className="text-right">{t("lineItems")}</TableHead>
              ) : null}
              <TableHead>{t("fingerprint")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.employeeCode}>
                <TableCell>
                  {row.employeeCode}
                  {row.employeeName ? ` · ${row.employeeName}` : ""}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {money.format(row.gross / 100)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {money.format(row.deductions / 100)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {money.format(row.net / 100)}
                </TableCell>
                {lines ? (
                  <TableCell className="text-right tabular-nums">
                    {row.lineItemCount ?? 0}
                  </TableCell>
                ) : null}
                <TableCell className="max-w-48 font-mono text-xs break-all">
                  {row.sourceHash}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableScroller>
      <Facts
        dense
        items={[
          { label: t("gross"), value: money.format(totals.gross / 100) },
          {
            label: t("deductions"),
            value: money.format(totals.deductions / 100),
          },
          { label: t("net"), value: money.format(totals.net / 100) },
        ]}
      />
    </div>
  );
}
