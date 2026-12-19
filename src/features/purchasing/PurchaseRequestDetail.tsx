"use client";

import { useMutation, useQuery } from "@/lib/convex/react";
import type { FunctionReturnType } from "convex/server";
import { Copy } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState, type ReactNode } from "react";

import { api } from "../../../convex/_generated/api";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/buttonVariants";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormField } from "@/components/ui/FormField";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useQueryParams } from "@/lib/deepLink";
import {
  purchaseOrderPath,
  purchaseRequestCopyPath,
  ROUTES,
} from "@/lib/navigation";
import { Link } from "@/i18n/navigation";
import {
  formatDecimal,
  quantityUnitsAt,
} from "../../../convex/model/procurement/money";
import { PROCUREMENT_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import type { DecisionOutcome } from "../../../convex/model/procurement/approval";
import { PurchaseRequestEditor, useRequestOwner } from "./PurchaseRequestForm";
import { useCan } from "@/hooks/useCan";
import { PurchasingGate } from "./PurchasingGate";
import { SettingsCommand } from "./PurchasingSettings";
import { Input } from "@/components/ui/input";
import { RequestStatusBadge } from "./RequestStatusBadge";
import {
  draftFromRequest,
  moneyText,
  parseSubmitError,
  quantityText,
  readCommand,
} from "./purchaseDraft";

type Detail = NonNullable<
  Extract<
    FunctionReturnType<typeof api.procurement.requests.getMine>,
    { ok: true }
  >["value"]
>["request"];

export function PurchaseRequestDetail({
  purchaseRequestId,
}: {
  readonly purchaseRequestId: string;
}) {
  // The header is rendered with the record, so it can name the request.
  return (
    <PurchasingGate key={purchaseRequestId}>
      {(permissions) => (
        <DetailContent
          purchaseRequestId={purchaseRequestId}
          permissions={permissions}
        />
      )}
    </PurchasingGate>
  );
}

function DetailContent({
  purchaseRequestId,
  permissions,
}: {
  readonly purchaseRequestId: string;
  readonly permissions: readonly string[];
}) {
  const t = useTranslations("Purchasing");
  // The requester's writes outlive the editor: a live update can make the
  // request read-only before a pending write gets its answer.
  const owner = useRequestOwner(purchaseRequestId);
  // Each eligible read can supply controls even if another supplies the header.
  const canRequest = useCan("purchaseRequestsOwn", "read");
  const canCreateRequest = useCan("purchaseRequestsOwn", "create");
  const canUpdateRequest = useCan("purchaseRequestsOwn", "update");
  const canApprove = permissions.includes(
    PROCUREMENT_PERMISSION.approvalDecide,
  );
  const canSource = permissions.includes(PROCUREMENT_PERMISSION.sourcingManage);
  const mine = useQuery(
    api.procurement.requests.getMine,
    canRequest ? { purchaseRequestId } : "skip",
  );
  const assigned = useQuery(
    api.procurement.approvals.getAssigned,
    canApprove ? { purchaseRequestId } : "skip",
  );
  const ordering = useQuery(
    api.procurement.orders.requestSourcing,
    canSource ? { purchaseRequestId } : "skip",
  );
  const submitError = parseSubmitError(useQueryParams().get("submitError"));
  const own = mine?.ok ? mine.value : null;
  const approval = assigned?.ok ? assigned.value : null;
  const sourcing = ordering?.ok ? ordering.value : null;
  const request = own?.request ?? approval?.request ?? sourcing?.request;
  const header = (title: string, meta?: ReactNode, actions?: ReactNode) => (
    <PageHeader
      title={title}
      meta={meta}
      breadcrumbs={[{ label: t("title"), href: ROUTES.purchasing }]}
      backFallbackHref={ROUTES.purchasing}
    >
      {actions}
    </PageHeader>
  );
  if (request === undefined) {
    if (
      (canRequest && mine === undefined) ||
      (canApprove && assigned === undefined) ||
      (canSource && ordering === undefined)
    )
      return (
        <>
          {header(t("loadingRequest"))}
          <LedgerPanelStatus
            state={{ kind: "LOADING" }}
            label={t("loadingRequest")}
          />
        </>
      );
    return (
      <>
        {header(t("notFoundTitle"))}
        <Notice
          tone="muted"
          title={t("notFoundTitle")}
          body={t("notFoundBody")}
          testId="purchase-request-missing"
        />
      </>
    );
  }
  // The latest return explains what the requester should change.
  const returned =
    request.status === "RETURNED"
      ? [...request.decisions]
          .reverse()
          .find((decision) => decision.outcome === "RETURNED")
      : undefined;
  return (
    <>
      {header(
        `${request.number} · ${request.title}`,
        <>
          <RequestStatusBadge status={request.status} />
          <span>{t("requestedBy", { name: request.requester.name })}</span>
          {request.revision > 0 ? (
            <span>{t("revision", { revision: request.revision })}</span>
          ) : null}
        </>,
        // The requester can start a new request from one they no longer edit.
        own && !own.canEdit && canCreateRequest ? (
          <Link
            href={purchaseRequestCopyPath(request.purchaseRequestId)}
            className={buttonVariants({ variant: "outline" })}
            data-testid="copy-purchase-request"
          >
            <Copy aria-hidden="true" className="size-4" />
            {t("copyRequest")}
          </Link>
        ) : null,
      )}
      <div className="max-w-4xl space-y-4">
        {returned ? (
          <Notice
            tone="warning"
            role="status"
            title={t("returnedTitle")}
            {...(returned.reason === undefined
              ? {}
              : { body: returned.reason })}
            testId="purchase-request-returned"
          />
        ) : null}
        {own?.canEdit && (canUpdateRequest || canCreateRequest) ? (
          <PurchaseRequestEditor
            key={`editor-${request.purchaseRequestId}`}
            owner={owner}
            submitError={submitError}
            purchaseRequestId={request.purchaseRequestId}
            version={request.version}
            initial={draftFromRequest(request)}
            canUpdate={canUpdateRequest}
            canSubmit={canCreateRequest}
          />
        ) : (
          <>
            {/* A requester's change may still await its answer here. */}
            {own ? owner.notice("") : null}
            <RequestSummary request={request} />
          </>
        )}
        <DecisionPanel
          key={`decision-${request.purchaseRequestId}`}
          request={request}
          canDecide={approval?.canDecide === true}
        />
        {sourcing ? <Sourcing lines={sourcing.lines} /> : null}
        <RouteAndHistory request={request} />
      </div>
    </>
  );
}

function RequestSummary({ request }: { readonly request: Detail }) {
  const t = useTranslations("Purchasing");
  const locale = useLocale();
  const money = (minor: number) => moneyText(locale, minor, request.currency);
  return (
    <section
      aria-label={t("details")}
      className="space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        {(
          [
            [t("fields.department"), request.department],
            [t("fields.category"), request.category],
            [t("fields.destination"), request.destination],
            [t("fields.neededBy"), request.neededBy],
          ] as const
        ).map(([label, value]) =>
          value ? (
            <div key={label}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="text-text">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      {request.notes ? (
        <p className="text-sm whitespace-pre-line text-text">{request.notes}</p>
      ) : null}
      <ul className="divide-y divide-border">
        {request.lines.map((line) => (
          <li
            key={line.lineKey}
            className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm"
          >
            <span className="min-w-0 flex-1 wrap-anywhere text-text">
              {line.description}
            </span>
            <span className="text-muted tabular-nums">
              {quantityText(line)} × {money(line.unitPriceMinor)}
            </span>
            <span className="w-32 text-right font-medium text-text tabular-nums">
              {money(line.amountMinor)}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-right text-sm text-text">
        {t("total")}:{" "}
        <span className="font-semibold tabular-nums">
          {money(request.totalMinor)}
        </span>
      </p>
    </section>
  );
}

type SourcingLine = NonNullable<
  Extract<
    FunctionReturnType<typeof api.procurement.orders.requestSourcing>,
    { ok: true }
  >["value"]
>["lines"][number];

/** Each approved line's ordered and open quantity, linked to its orders. */
function Sourcing({ lines }: { readonly lines: readonly SourcingLine[] }) {
  const t = useTranslations("Purchasing.orders");
  const amount = (units: number, line: SourcingLine) =>
    `${formatDecimal(units, line.quantityScale)} ${line.unit}`;
  return (
    <section
      className="space-y-2 rounded-lg border border-border bg-surface p-4 text-sm"
      data-testid="purchase-request-sourcing"
    >
      <h2 className="font-semibold text-text">{t("sourcingTitle")}</h2>
      <ul className="space-y-2">
        {lines.map((line) => (
          <li key={line.lineKey}>
            <p className="text-text">
              {t("sourcingLine", {
                lineKey: line.lineKey,
                ordered: amount(line.orderedUnits, line),
                open: amount(line.openUnits, line),
                canceled: amount(line.canceledUnits, line),
              })}
            </p>
            {line.demandId ? (
              <WithdrawDemand line={line} demandId={line.demandId} />
            ) : null}
            {line.withdrawals?.map((entry, i) => (
              <p className="text-xs text-muted" key={i}>
                {t("withdrawHistory", {
                  quantity: amount(entry.units, line),
                  by: entry.withdrawnByName,
                  reason: entry.reason,
                })}
              </p>
            ))}
            <ul className="flex flex-wrap gap-x-3 text-xs">
              {line.orders.map((order) => (
                <li key={order.orderId}>
                  <Link
                    href={purchaseOrderPath(order.orderId)}
                    className="text-link underline-offset-2 hover:underline"
                  >
                    {t("orderLink", {
                      number: order.number,
                      quantity: amount(order.holdingUnits, line),
                    })}
                  </Link>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

function WithdrawDemand({
  line,
  demandId,
}: {
  line: SourcingLine;
  demandId: string;
}) {
  const t = useTranslations("Purchasing.orders");
  const id = useId();
  const withdraw = useMutation(api.procurement.orders.withdrawDemand);
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [reviewed, setReviewed] = useState(line.openUnits);
  const initial = formatDecimal(reviewed, line.quantityScale);
  const reset = () => {
    setReviewed(line.openUnits);
    setQuantity(formatDecimal(line.openUnits, line.quantityScale));
    setReason("");
  };
  return (
    <SettingsCommand
      scopeKey={demandId}
      trigger={
        line.openUnits > 0 ? { label: t("withdraw"), outline: true } : null
      }
      title={t("withdraw")}
      description={t("withdrawBody", {
        line: line.lineKey,
        quantity: initial + " " + line.unit,
      })}
      confirmLabel={t("withdrawConfirm")}
      testId="purchasing-withdraw-demand"
      tone="destructive"
      reset={reset}
      draft={{
        dirty: Boolean(reason) || quantity !== initial,
        discard: reset,
      }}
      send={(requestId) => {
        const units = quantityUnitsAt(quantity, line.quantityScale);
        if (units === null || units > reviewed)
          return { code: "FIELD_INVALID", field: "quantityUnits" };
        if (!reason.trim()) return { code: "REASON_REQUIRED", field: "reason" };
        const args = {
          demandId,
          quantityUnits: units,
          expectedOpenUnits: reviewed,
          reason: reason.trim(),
        };
        return withdraw({ requestId: requestId(args), ...args });
      }}
    >
      {(field, pending) => (
        <div className="space-y-3">
          <FormField id={id + "-quantity"} label={t("withdrawQuantity")}>
            {(props) => (
              <Input
                {...props}
                disabled={pending}
                aria-invalid={field === "quantityUnits"}
                inputMode="decimal"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            )}
          </FormField>
          <FormField id={id + "-reason"} label={t("withdrawReason")}>
            {(props) => (
              <Input
                {...props}
                disabled={pending}
                aria-invalid={field === "reason"}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </FormField>
        </div>
      )}
    </SettingsCommand>
  );
}

function RouteAndHistory({ request }: { readonly request: Detail }) {
  const t = useTranslations("Purchasing");
  const format = useFormatter();
  const route = request.route;
  const actorName = (decision: Detail["decisions"][number]) =>
    decision.channel === "LINE"
      ? t("actorViaLine", { name: decision.actorName })
      : decision.actorName;
  return (
    <section className="space-y-3 rounded-lg border border-border bg-surface p-4">
      {route ? (
        <div className="space-y-1 text-sm">
          <h2 className="font-semibold text-text">{t("routeTitle")}</h2>
          <p className="text-text">
            {route.matchedBy === "RULE" && route.ruleName
              ? t("routeRule", { name: route.ruleName })
              : t("routeOwner")}
          </p>
          {route.fallbackReason === "NO_MATCHING_RULE" ||
          route.fallbackReason === "ONLY_CONFLICTED_APPROVERS" ? (
            <p className="text-muted">
              {t(`routeFallback.${route.fallbackReason}`)}
            </p>
          ) : null}
          <p className="text-muted">
            {t("approvers", {
              names: route.approvers.map((person) => person.name).join(", "),
            })}
          </p>
        </div>
      ) : null}
      <div className="space-y-2 text-sm">
        <h2 className="font-semibold text-text">{t("historyTitle")}</h2>
        {request.reassignments?.map((entry, index) => (
          <p key={index}>
            {t("settings.reassignmentHistory", {
              from: entry.fromApprovers.map((p) => p.name).join(", "),
              to: entry.toApprover.name,
              by: entry.reassignedByName,
              reason: entry.reason,
              date: format.dateTime(entry.reassignedAt, {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}
          </p>
        ))}
        {request.decisions.length === 0 && !request.reassignments?.length ? (
          <p className="text-muted">{t("historyEmpty")}</p>
        ) : (
          <ol className="space-y-2" data-testid="purchase-request-decisions">
            {request.decisions.map((decision) => (
              <li
                key={`${decision.revision}-${decision.decidedAt}`}
                className="rounded-md border border-border p-3"
              >
                <p className="font-medium text-text">
                  {t(`outcome.${decision.outcome}`)}
                </p>
                <p className="text-xs text-muted">
                  {decision.onBehalfOfName
                    ? t("decisionOnBehalf", {
                        name: actorName(decision),
                        principal: decision.onBehalfOfName,
                        revision: decision.revision,
                      })
                    : t("decisionBy", {
                        name: actorName(decision),
                        revision: decision.revision,
                      })}
                  {" · "}
                  {format.dateTime(decision.decidedAt, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </p>
                {decision.reason ? (
                  <p className="mt-1 whitespace-pre-line text-text">
                    {decision.reason}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

const OUTCOME_ACTION: Readonly<Record<DecisionOutcome, string>> = {
  APPROVED: "approve",
  RETURNED: "return",
  REJECTED: "reject",
};

/** Approve, return or reject the revision on screen, through one confirmation. */
function DecisionPanel({
  request,
  canDecide,
}: {
  readonly request: Detail;
  readonly canDecide: boolean;
}) {
  const t = useTranslations("Purchasing");
  const locale = useLocale();
  const reasonId = useId();
  const decide = useMutation(api.procurement.approvals.decide);
  const [decision, setDecision] = useState<{
    readonly outcome: DecisionOutcome;
    readonly revision: number;
    readonly version: number;
    readonly total: string;
  } | null>(null);
  const lastDecision = useRef(decision);
  const dialog = useRef<DialogCompletionHandle>(null);
  const [decisionEpoch, setDecisionEpoch] = useState(0);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<string>();
  const operation = useAsyncOperation({
    scope: `purchase-request-decision:${request.purchaseRequestId}`,
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  // The confirmation keeps the revision and version it was opened for.
  const open = (outcome: DecisionOutcome) => {
    setReason("");
    setFailure(undefined);
    const selection = {
      outcome,
      revision: request.revision,
      version: request.version,
      total: moneyText(locale, request.totalMinor, request.currency),
    };
    lastDecision.current = selection;
    setDecision(selection);
  };
  const confirm = () => {
    if (decision === null || operation.busy) return;
    if (decision.outcome !== "APPROVED" && reason.trim() === "") {
      setFailure("REASON_REQUIRED");
      return;
    }
    const args = {
      purchaseRequestId: request.purchaseRequestId,
      outcome: decision.outcome,
      expectedRevision: decision.revision,
      expectedVersion: decision.version,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    };
    void operation.run(
      async () =>
        readCommand(
          await decide({
            requestId: operation.request(JSON.stringify(args), "ephemeral"),
            ...args,
          }),
        ),
      (result) => {
        operation.clearRequests();
        if (!result.ok) {
          setFailure(result.code);
          return;
        }
        // Success consumes the confirmation's entry once the write settles.
        lastDecision.current = null;
        setReason("");
        operation.complete(() =>
          dialog.current?.complete(() => {
            setDecision(null);
            setDecisionEpoch((epoch) => epoch + 1);
          }),
        );
      },
    );
  };
  return (
    <>
      {canDecide ? (
        <section
          aria-labelledby={`${reasonId}-title`}
          className="space-y-3 rounded-lg border border-border bg-surface p-4"
        >
          <div>
            <h2
              id={`${reasonId}-title`}
              className="text-sm font-semibold text-text"
            >
              {t("decideTitle")}
            </h2>
            <p className="text-sm text-muted">
              {t("decideBody", { revision: request.revision })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => open("APPROVED")}>
              {t("approve")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => open("RETURNED")}
            >
              {t("return")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => open("REJECTED")}
            >
              {t("reject")}
            </Button>
          </div>
        </section>
      ) : null}
      <ConfirmDialog
        open={decision !== null}
        completionRef={dialog}
        backRevocationEpoch={decisionEpoch}
        onOpenChange={(next) => {
          if (!next) setDecision(null);
          else if (
            canDecide &&
            lastDecision.current?.version === request.version
          )
            setDecision(lastDecision.current);
          else setDecisionEpoch((epoch) => epoch + 1);
        }}
        title={
          decision === null
            ? ""
            : t(`confirm.${decision.outcome}`, { number: request.number })
        }
        description={t("confirmBody", {
          revision: decision?.revision ?? request.revision,
          total:
            decision?.total ??
            moneyText(locale, request.totalMinor, request.currency),
        })}
        cancelLabel={t("cancel")}
        confirmLabel={
          decision === null ? "" : t(OUTCOME_ACTION[decision.outcome])
        }
        pendingLabel={t("recording")}
        tone={decision?.outcome === "REJECTED" ? "destructive" : "default"}
        pending={operation.busy}
        error={
          failure
            ? t(`errors.${failure}`)
            : operation.error
              ? t("errors.UNKNOWN")
              : null
        }
        onConfirm={confirm}
        testId="purchase-decision-dialog"
      >
        <DecisionDraft reason={reason} discard={() => setReason("")} />
        <FormField
          id={`${reasonId}-reason`}
          label={decision?.outcome === "APPROVED" ? t("comment") : t("reason")}
          required={decision?.outcome !== "APPROVED"}
          hint={t("reasonHint")}
        >
          {(props) => (
            <textarea
              {...props}
              value={reason}
              rows={3}
              maxLength={1000}
              disabled={operation.busy}
              onChange={(event) => {
                setReason(event.target.value);
                if (failure === "REASON_REQUIRED") setFailure(undefined);
              }}
              className="w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-ring"
            />
          )}
        </FormField>
      </ConfirmDialog>
    </>
  );
}

/** Register the note against the shared dialog's foreground scope. */
function DecisionDraft({
  reason,
  discard,
}: {
  readonly reason: string;
  readonly discard: () => void;
}) {
  useNavigationDraft({ dirty: reason.trim() !== "", pending: false, discard });
  return null;
}
