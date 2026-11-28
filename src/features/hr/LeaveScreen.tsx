"use client";

import { useWorkflowStep } from "@/hooks/useWorkflowStep";

import { useConvex, useMutation, useQuery } from "convex/react";
import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  useDraftGuard,
  usePendingGuard,
} from "@/components/providers/draftGuard";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useDeepLinkFocus, useQueryParams } from "@/lib/deepLink";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { Link } from "@/i18n/navigation";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { SelectControl } from "@/components/ui/SelectControl";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES } from "@/lib/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";
import type { LeaveType } from "../../../convex/model/hr/policy";
import { formatBusinessDate, formatDateTime } from "./format";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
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
  ASSISTANT_ENABLED,
  lineChatHref,
  type LeavePrefill,
} from "./assistantRoutes";
import { useAssistantIdentity } from "./AssistantIdentityGuard";
import { takeLeaveGrant } from "./leavePrefill";
import { useLeaveDraft, type LeaveDraft } from "./useLeaveDraft";
import { useHrWrite, type HrWriteState } from "./useHrWrite";
import { HrStackFirst, useHrCursorStack } from "./HrPagedList";

type SelfLeave = Extract<RefValue<typeof hrRefs.leaveSelf>, { ok: true }>;
export type LeaveRequest = SelfLeave["requests"][number];
type LeaveReceipt = { readonly documentId?: string; readonly status?: string };

export function HrLeaveScreen() {
  const t = useTranslations("Hr.leave");
  const back = useHrBack();
  const identity = useHrAccess().identityKey;
  return (
    <>
      <PageHeader title={t("title")} summary={t("summary")} {...back} />
      <HrGate code={HR_CODES.self}>
        <LeaveContent key={identity} />
      </HrGate>
    </>
  );
}
function LeaveContent() {
  const outcome = useQuery(hrRefs.leaveSelf, {});
  return (
    <HrQueryState outcome={outcome}>
      {() =>
        outcome?.ok ? (
          outcome.value.ok ? (
            <LeaveView key={outcome.value.employeeId} result={outcome.value} />
          ) : (
            <HrInlineError code={outcome.value.code} />
          )
        ) : null
      }
    </HrQueryState>
  );
}
function LeaveView({ result }: { readonly result: SelfLeave }) {
  const t = useTranslations("Hr.leave");
  const history = useWorkflowStep(
    "leaveHistory",
    `hr-leave-history:${result.employeeId}`,
    true,
  );
  const historyOpen = history.active;
  return (
    <div className="space-y-6">
      {result.gate ? (
        <Notice
          tone="warning"
          title={t("gate")}
          body={t("gateHint")}
          testId="hr-leave-gate"
        />
      ) : null}
      {result.gate === "OPENING_BALANCE_REQUIRED" ? (
        <RenewEntitlements employeeId={result.employeeId} />
      ) : null}
      <Panel className="space-y-4">
        <SectionTitle>{t("balances")}</SectionTitle>
        {result.accounts.length === 0 ? (
          <p className="text-sm text-muted">{t("noAccounts")}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {result.accounts.map((account) => (
              <section
                key={account.type}
                className="space-y-2 rounded-lg border border-border p-3"
              >
                <h3 className="font-semibold text-text">
                  {t(`types.${account.type}`)}
                </h3>
                <Facts
                  dense
                  items={[
                    {
                      label: t("available"),
                      value:
                        account.type === "SICK" || account.type === "MILITARY"
                          ? t("actualDuration")
                          : Math.max(0, account.available),
                    },
                    {
                      label: t("paidAvailable"),
                      value: account.paidAvailable,
                    },
                    { label: t("used"), value: account.used },
                    { label: t("reserved"), value: account.reserved },
                  ]}
                />
              </section>
            ))}
          </div>
        )}
      </Panel>
      {result.gate === null ? (
        <LeaveForm employeeId={result.employeeId} types={result.types} />
      ) : null}
      <Panel className="space-y-4">
        <SectionTitle>{t("requests")}</SectionTitle>
        {historyOpen ? (
          <LeaveHistory today={result.today} close={history.back} />
        ) : (
          <>
            {result.requests.length === 0 ? (
              <EmptyState title={t("empty")} />
            ) : (
              <ul className="space-y-3">
                {result.requests.map((request) => (
                  <li key={request._id}>
                    <LeaveRequestCard
                      request={request}
                      actions={
                        <LeaveCancel request={request} today={result.today} />
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
            {result.requestsComplete === false ? (
              <Button variant="outline" onClick={history.enter}>
                {t("browse")}
              </Button>
            ) : null}
          </>
        )}
      </Panel>
    </div>
  );
}
type ChargePreview = Extract<
  RefValue<typeof hrRefs.previewLeave>,
  { ok: true }
>;
type LeaveFormProps = {
  readonly employeeId: string;
  readonly types: SelfLeave["types"];
  readonly retained?: LeaveRequest;
};

export function LeaveForm(props: LeaveFormProps) {
  return ASSISTANT_ENABLED && !props.retained ? (
    <AssistantLeaveForm {...props} />
  ) : (
    <LeaveFormContent {...props} />
  );
}

function AssistantLeaveForm(props: LeaveFormProps) {
  const actor = useAssistantIdentity();
  return (
    <LeaveFormContent
      key={actor?.identity}
      {...props}
      draftIdentity={actor?.identity}
    />
  );
}

function LeaveFormContent({
  employeeId,
  types,
  retained,
  draftIdentity,
}: LeaveFormProps & { readonly draftIdentity?: string | undefined }) {
  const t = useTranslations("Hr.leave");
  const writeCopy = useTranslations("Hr.write");
  const id = useId();
  const client = useConvex();
  const submit = useMutation(hrRefs.submitLeave);
  const resubmit = useMutation(hrRefs.resubmitLeave);
  const write = useHrWrite<LeaveReceipt>(
    retained
      ? `leave-resubmit:${employeeId}:${retained._id}:${retained.version}`
      : `leave-submit:${employeeId}`,
  );
  const [preview, setPreview] = useState<ChargePreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );
  const initialDraft: LeaveDraft = {
    type: retained?.type ?? ("ANNUAL" as LeaveType),
    from: retained?.from ?? "",
    to: retained?.to ?? "",
    reason: retained?.reason ?? "",
    evidence: retained?.evidence ?? "",
    eventDate: retained?.eventDate ?? "",
  };
  const recovery = write.locked
    ? "wait"
    : write.state.kind === "RECONCILED" && write.state.status === "COMMITTED"
      ? "committed"
      : "resume";
  const { draft, save, restored } = useLeaveDraft(
    initialDraft,
    draftIdentity,
    recovery,
  );
  const assistant = useTranslations("Hr.assistant");
  const locale = useLocale();
  const query = useQueryParams();
  const newRequest = !!draftIdentity && query.get("new") === "1";
  const grantId = newRequest ? query.get("g") : null;
  const usedGrant = useRef<string | null>(null);
  const [prefill, setPrefill] = useState<LeavePrefill | null>(null);
  const [prefilled, setPrefilled] = useState(false);
  const [lineFlow, setLineFlow] = useState<{
    grantId: string;
    expiresAt: number;
    receiptId?: string;
  }>();
  const wide = useMediaQuery("(min-width: 1024px)");
  const lineAccount = useQuery(
    hrRefs.lineContext,
    lineFlow &&
      lineFlow.grantId === grantId &&
      !wide &&
      write.state.kind === "SAVED" &&
      lineFlow.receiptId !== undefined &&
      lineFlow.receiptId === write.state.value.documentId
      ? {}
      : "skip",
  );
  const chatHref =
    lineAccount?.ok && lineAccount.value.status === "linked"
      ? lineChatHref(lineAccount.value.basicId)
      : undefined;
  useDeepLinkFocus(
    newRequest ? "hr-new-leave" : null,
    restored,
    grantId ?? "new",
  );
  const [invalid, setInvalid] = useState(false);
  const clearPreview = () => {
    generation.current += 1;
    setPreview(null);
    setConfirmed(false);
    setPreviewError(null);
    setPreviewing(false);
  };
  const change = (key: keyof typeof draft, value: string) => {
    clearPreview();
    if (write.state.kind !== "IDLE") write.reset();
    setPrefilled(false);
    save({ ...draft, [key]: value });
  };
  const reset = () => {
    clearPreview();
    save(initialDraft);
    setPrefill(null);
    setPrefilled(false);
    setInvalid(false);
  };
  const dirty =
    (!retained && draft.type !== initialDraft.type) ||
    draft.from !== "" ||
    draft.to !== "" ||
    draft.reason !== "" ||
    draft.evidence !== "" ||
    draft.eventDate !== "";
  useDraftGuard(
    !write.locked && dirty,
    reset,
    write.pending || previewing,
    retained ? undefined : `hr-leave-history:${employeeId}`,
  );
  function applyPrefill(values: LeavePrefill) {
    clearPreview();
    if (write.state.kind !== "IDLE") write.reset();
    save({ ...initialDraft, ...values });
    setPrefill(null);
    setPrefilled(true);
  }
  const receivePrefill = useEffectEvent(
    (id: string, identity: string, language: string) => {
      if (usedGrant.current === id) return;
      usedGrant.current = id;
      const bundle = takeLeaveGrant(id, identity, language);
      if (!bundle || write.locked || previewing) return;
      if (bundle.lineHandoffId)
        setLineFlow({ grantId: id, expiresAt: Date.now() + 30 * 60 * 1000 });
      const { values } = bundle;
      if (!values.type && !values.from && !values.to) return;
      const supportedType =
        values.type && types.includes(values.type) ? values.type : undefined;
      const safeValues = {
        ...values,
        type: supportedType ?? initialDraft.type,
      };
      if (dirty) setPrefill(safeValues);
      else applyPrefill(safeValues);
    },
  );
  useEffect(() => {
    if (!grantId || !draftIdentity || !restored) return;
    let disposed = false;
    // The grant lives outside React. Consume it after the destination commits.
    queueMicrotask(() => {
      if (!disposed) receivePrefill(grantId, draftIdentity, locale);
    });
    return () => {
      disposed = true;
    };
  }, [grantId, draftIdentity, locale, restored]);
  const payload = () => ({
    type: draft.type,
    from: draft.from,
    to: draft.to,
    reason: draft.reason.trim(),
    ...(draft.evidence.trim() ? { evidence: draft.evidence.trim() } : {}),
    ...(["SPOUSE", "NEWBORN_CARE", "MATERNITY"].includes(draft.type) &&
    draft.eventDate
      ? { eventDate: draft.eventDate }
      : {}),
  });
  const check = async () => {
    if (
      !draft.from ||
      !draft.to ||
      draft.to < draft.from ||
      draft.reason.trim().length < 3
    ) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    const attempt = ++generation.current;
    setPreview(null);
    setConfirmed(false);
    setPreviewError(null);
    setPreviewing(true);
    try {
      const outcome = await client.query(hrRefs.previewLeave, {
        ...payload(),
        ...(retained
          ? { leaveRequestId: retained._id, expectedVersion: retained.version }
          : {}),
      });
      if (generation.current !== attempt) return;
      if (!outcome.ok) setPreviewError("ACCESS_DENIED");
      else if (!outcome.value.ok) setPreviewError(outcome.value.code);
      else setPreview(outcome.value);
    } catch {
      if (generation.current === attempt) setPreviewError("UNKNOWN");
    } finally {
      if (generation.current === attempt) setPreviewing(false);
    }
  };
  const complete = (result: HrWriteState<LeaveReceipt>) => {
    if (result.kind === "SAVED") {
      const timestamp = Date.now();
      const receiptId = result.value.documentId;
      setLineFlow((flow) => {
        if (!flow || flow.expiresAt <= timestamp) return undefined;
        return flow.receiptId || !receiptId ? flow : { ...flow, receiptId };
      });
      reset();
    }
    if (result.kind === "REFUSED") {
      clearPreview();
      if (result.code === "LEAVE_PREVIEW_STALE")
        setPreviewError("LEAVE_PREVIEW_STALE");
    }
  };
  const finish = async () => {
    if (!preview || !confirmed || write.locked || previewing) return;
    const fields = { ...payload(), expectedPreviewHash: preview.previewHash };
    const result = await write.submit((requestId) =>
      retained
        ? resubmit({
            requestId,
            ...fields,
            leaveRequestId: retained._id,
            expectedVersion: retained.version,
          })
        : submit({ requestId, ...fields }),
    );
    complete(result);
  };
  return (
    <Panel id={retained ? undefined : "hr-new-leave"} className="space-y-4">
      <SectionTitle>{t(retained ? "resubmit" : "request")}</SectionTitle>
      {retained ? (
        <p className="text-sm text-muted">{t("resubmitHint")}</p>
      ) : null}
      <p className="max-w-prose text-sm text-muted">{t("wholeDaysHint")}</p>
      {prefill ? (
        <div
          role="status"
          className="space-y-2 rounded-lg border border-border p-3 text-sm"
        >
          <p>{assistant("draftExists")}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPrefill(null)}
            >
              {assistant("keepDraft")}
            </Button>
            <Button
              type="button"
              disabled={write.locked || previewing}
              onClick={() => applyPrefill(prefill)}
            >
              {assistant("replaceDraft")}
            </Button>
          </div>
        </div>
      ) : null}
      {prefilled ? (
        <p role="status" className="text-sm text-muted">
          {assistant("prefilled")}
        </p>
      ) : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void finish();
        }}
        noValidate
        className="space-y-4"
      >
        <fieldset
          disabled={write.locked}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <FormField id={`${id}-type`} label={t("type")} required>
            {(field) => (
              <SelectControl
                id={field.id}
                value={draft.type}
                placeholder={t("type")}
                emptyLabel={t("type")}
                options={types.map((type) => ({
                  value: type,
                  label: t(`types.${type}`),
                }))}
                onValueChange={(value) => change("type", value)}
              />
            )}
          </FormField>
          {(["from", "to"] as const).map((key) => (
            <FormField key={key} id={`${id}-${key}`} label={t(key)} required>
              {(field) => (
                <Input
                  {...field}
                  type="date"
                  value={draft[key]}
                  onChange={(event) => change(key, event.target.value)}
                />
              )}
            </FormField>
          ))}
          <FormField
            id={`${id}-reason`}
            label={t("reason")}
            required
            className="sm:col-span-2 lg:col-span-3"
          >
            {(field) => (
              <Input
                {...field}
                value={draft.reason}
                maxLength={1000}
                onChange={(event) => change("reason", event.target.value)}
              />
            )}
          </FormField>
          <FormField
            id={`${id}-evidence`}
            label={t("evidence")}
            className="sm:col-span-2"
          >
            {(field) => (
              <Input
                {...field}
                value={draft.evidence}
                maxLength={1000}
                onChange={(event) => change("evidence", event.target.value)}
              />
            )}
          </FormField>
          {["SPOUSE", "NEWBORN_CARE", "MATERNITY"].includes(draft.type) ? (
            <FormField id={`${id}-event`} label={t("eventDate")} required>
              {(field) => (
                <Input
                  {...field}
                  type="date"
                  value={draft.eventDate}
                  onChange={(event) => change("eventDate", event.target.value)}
                />
              )}
            </FormField>
          ) : null}
        </fieldset>
        {invalid ? (
          <Notice tone="danger" role="alert" title={t("invalid")} />
        ) : null}
        <Button
          type="button"
          variant="outline"
          disabled={write.locked || previewing}
          onClick={() => void check()}
        >
          {t(previewing ? "previewing" : "preview")}
        </Button>
        {previewError === "LEAVE_PREVIEW_STALE" ? (
          <Notice tone="warning" role="alert" title={t("previewStale")} />
        ) : previewError === "ACCESS_DENIED" ? (
          <Notice
            tone="danger"
            role="alert"
            title={writeCopy("denied")}
            body={writeCopy("deniedHint")}
          />
        ) : previewError ? (
          <HrInlineError code={previewError} />
        ) : null}
        {preview ? (
          <section
            className="bg-surface-alt space-y-3 rounded-lg p-4"
            data-testid="hr-leave-preview"
          >
            <h3 className="font-semibold text-text">{t("previewTitle")}</h3>
            <p className="text-sm text-muted">{t("previewHint")}</p>
            <p className="text-sm text-muted">
              {t(
                preview.type === "MATERNITY" ? "calendarBasis" : "workingBasis",
              )}
            </p>
            <Facts
              items={[
                { label: t("previewDays"), value: preview.days },
                { label: t("previewPaidDays"), value: preview.paidDays },
                {
                  label: t("previewPayPercent"),
                  value: `${preview.payPercent}%`,
                },
              ]}
            />
            <ul
              className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-text"
              aria-label={t("previewDays")}
            >
              {preview.dates.map((date) => (
                <li key={date}>
                  <time dateTime={date}>{date}</time>
                </li>
              ))}
            </ul>
            <CheckboxField
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              disabled={write.locked}
              label={t("previewConfirm")}
            />
          </section>
        ) : null}
        <Button
          type="submit"
          disabled={write.locked || !preview || !confirmed || previewing}
        >
          {write.pending
            ? t("submitting")
            : t(retained ? "resubmit" : "submit")}
        </Button>
        {newRequest &&
        write.state.kind === "SAVED" &&
        write.state.value.documentId ? (
          <div
            role="status"
            className="bg-surface-alt space-y-2 rounded-lg border border-border p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold text-text">
                {assistant("submitted")}
              </p>
              <StatusBadge tone="warning" label={t("status.PENDING")} />
            </div>
            <Link
              className="inline-flex min-h-touch items-center font-semibold text-link underline"
              href={`${ROUTES.hrLeave}/${encodeURIComponent(write.state.value.documentId)}`}
            >
              {assistant("viewReceipt")}
            </Link>
            {chatHref ? (
              <Button asChild variant="outline">
                <a href={chatHref} rel="noreferrer">
                  {assistant("backToLine")}
                </a>
              </Button>
            ) : null}
          </div>
        ) : (
          <WriteFeedback
            state={write.state}
            onRetry={() => void write.retry().then(complete)}
          />
        )}
      </form>
    </Panel>
  );
}

export function LeaveRequestCard({
  request,
  actions,
}: {
  readonly request: Omit<LeaveRequest, "_creationTime" | "orgId">;
  readonly actions?: ReactNode;
}) {
  const t = useTranslations("Hr.leave");
  const locale = useLocale();
  const timezone = useHrAccess().timezone ?? "Asia/Bangkok";
  return (
    <article className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold text-text">
            {t(`types.${request.type}`)}
          </h3>
          <p className="text-sm text-muted">
            {formatBusinessDate(request.from, locale)} –{" "}
            {formatBusinessDate(request.to, locale)}
          </p>
        </div>
        <StatusBadge
          tone={
            request.status === "APPROVED"
              ? "success"
              : request.status === "RETURNED"
                ? "warning"
                : request.status === "CANCELLED" ||
                    request.status === "WITHDRAWN"
                  ? "neutral"
                  : "pending"
          }
          label={t(`status.${request.status}`)}
        />
      </div>
      <p className="text-sm wrap-anywhere whitespace-pre-wrap text-text">
        {request.reason}
      </p>
      <p className="text-xs text-muted">
        {t("workingDays", { days: request.days, paidDays: request.paidDays })}
      </p>
      {request.evidence ? (
        <p className="text-sm wrap-anywhere whitespace-pre-wrap text-muted">
          {t("evidence")}: {request.evidence}
        </p>
      ) : null}
      {request.history.length ? (
        <details>
          <summary className="min-h-touch cursor-pointer text-sm text-link">
            {t("timeline")}
          </summary>
          <ol className="divide-y divide-border">
            {request.history.map((entry, index) => (
              <li
                key={`${entry.at}-${index}`}
                className="space-y-1 py-3 text-sm"
              >
                <p className="font-medium text-text">
                  {t.has(`history.${entry.action}`)
                    ? t(`history.${entry.action}`)
                    : t(`status.${request.status}`)}
                </p>
                <time
                  dateTime={new Date(entry.at).toISOString()}
                  className="text-xs text-muted"
                >
                  {formatDateTime(entry.at, locale, timezone)}
                </time>
                {entry.reason ? (
                  <p className="wrap-anywhere whitespace-pre-wrap text-muted">
                    {entry.reason}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <Link
        className="inline-flex min-h-touch items-center text-sm text-link"
        href={`/hr/leave/${request._id}`}
      >
        {t("detail")}
      </Link>
      {actions}
    </article>
  );
}
export function LeaveCancel({
  request,
  today,
}: {
  readonly request: LeaveRequest;
  readonly today: string;
}) {
  const t = useTranslations("Hr.leave");
  const cancel = useMutation(hrRefs.cancelLeave);
  const write = useHrWrite(`leave-cancel:${request.employeeId}:${request._id}`);
  usePendingGuard(write.pending);
  if (request.status !== "PENDING" && request.status !== "APPROVED")
    return null;
  if (request.status === "APPROVED" && request.from <= today)
    return <p className="text-xs text-muted">{t("startedHint")}</p>;
  return (
    <div className="space-y-3">
      <Button
        variant="outline"
        disabled={write.locked}
        onClick={() =>
          void write.submit((requestId) =>
            cancel({
              requestId,
              leaveRequestId: request._id,
              expectedVersion: request.version,
            }),
          )
        }
      >
        {t(request.status === "PENDING" ? "cancelDraft" : "cancel")}
      </Button>
      <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
    </div>
  );
}

function RenewEntitlements({ employeeId }: { readonly employeeId: string }) {
  const t = useTranslations("Hr.leave");
  const renew = useMutation(hrRefs.renewLeaveEntitlements);
  const write = useHrWrite(`leave-renewal:${employeeId}`);
  usePendingGuard(write.pending);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t("renewHint")}</p>
      <Button
        disabled={write.locked}
        onClick={() => void write.submit((requestId) => renew({ requestId }))}
      >
        {t("renew")}
      </Button>
      <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
    </div>
  );
}
function LeaveHistory({
  today,
  close,
}: {
  readonly today: string;
  readonly close: () => void;
}) {
  const t = useTranslations("Hr.leave");
  return (
    <div className="space-y-4">
      <Button variant="outline" onClick={close}>
        {t("returnCurrent")}
      </Button>
      <LeaveHistoryList today={today} scope="leave-history" />
    </div>
  );
}

export function LeaveHistoryList({
  today,
  scope,
}: {
  readonly today: string;
  readonly scope: string;
}) {
  const t = useTranslations("Hr.leave");
  const [cursors, , nav] = useHrCursorStack(scope);
  const outcome = useQuery(hrRefs.leaveHistory, {
    paginationOpts: { numItems: 50, cursor: cursors.at(-1) ?? null },
  });
  return (
    <div className="space-y-4">
      <HrQueryState outcome={outcome}>
        {() =>
          outcome?.ok ? (
            outcome.value.ok ? (
              <>
                {outcome.value.page.length === 0 ? (
                  <EmptyState title={t("empty")} />
                ) : null}
                <ul className="space-y-3">
                  {outcome.value.page.map((request) => (
                    <li key={request._id}>
                      <LeaveRequestCard
                        request={request}
                        actions={
                          <LeaveCancel request={request} today={today} />
                        }
                      />
                    </li>
                  ))}
                </ul>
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
                        const cursor = outcome.value.continueCursor;
                        guardedNavigate(() => nav.next(cursor));
                      }
                    }}
                  >
                    {t("next")}
                  </Button>
                </div>
              </>
            ) : (
              <HrInlineError code={outcome.value.code} />
            )
          ) : null
        }
      </HrQueryState>
    </div>
  );
}
