"use client";

import type { FunctionReturnType } from "convex/server";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import type { api } from "../../../convex/_generated/api";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { Link } from "@/i18n/navigation";
import { purchaseOrderPath } from "@/lib/navigation";
import { moneyText } from "./purchaseDraft";

export type Decision = Extract<
  FunctionReturnType<typeof api.procurement.releaseRules.decisions>,
  { ok: true }
>["value"]["items"][number];

const TONE: Readonly<Record<Decision["outcome"], BadgeTone>> = {
  QUEUED: "success",
  WOULD_RELEASE: "pending",
  HELD: "warning",
};

export function DecisionBadge({
  outcome,
}: {
  readonly outcome: Decision["outcome"];
}) {
  const t = useTranslations("Purchasing.automatic");
  return <StatusBadge tone={TONE[outcome]} label={t(`outcome.${outcome}`)} />;
}

/** Why the rule held an order, and which rule versions decided. */
function DecisionFacts({ decision }: { readonly decision: Decision }) {
  const t = useTranslations("Purchasing.automatic");
  return (
    <>
      <p className="text-muted">
        {t("versions", {
          mode: t(`mode.${decision.mode}`),
          organization: decision.organizationRuleVersion,
          supplier:
            decision.supplierRuleVersion === undefined
              ? t("noSupplierRule")
              : t("supplierVersion", { version: decision.supplierRuleVersion }),
        })}
      </p>
      {decision.reasons.length > 0 ? (
        <ul className="list-disc space-y-1 ps-5 text-text">
          {decision.reasons.map((reason) => (
            <li key={reason}>{t(`reason.${reason}`)}</li>
          ))}
        </ul>
      ) : null}
      {decision.reservation ? (
        <p className="text-xs text-muted">
          {t(`reservation.${decision.reservation}`)}
        </p>
      ) : null}
    </>
  );
}

/**
 * The automatic release decision on the order's current revision: released
 * by the rule, what a dry run would have done, or held for the buyer with
 * every reason. Presentation only; release stays on the order's actions.
 */
export function ReleaseDecision({
  decision,
}: {
  readonly decision: Decision | undefined;
}) {
  const t = useTranslations("Purchasing.automatic");
  const format = useFormatter();
  const id = useId();
  if (decision === undefined) return null;
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-2 rounded-lg border border-border bg-surface p-4 text-sm print:hidden"
      data-testid="purchase-order-automatic-release"
    >
      <h2
        id={`${id}-title`}
        className="flex flex-wrap items-center gap-2 font-semibold text-text"
      >
        {t("title")}
        <DecisionBadge outcome={decision.outcome} />
      </h2>
      <p className="text-text">
        {t(`summary.${decision.outcome}`, {
          at: format.dateTime(decision.evaluatedAt, {
            dateStyle: "medium",
            timeStyle: "short",
          }),
        })}
      </p>
      <DecisionFacts decision={decision} />
      {decision.basis.length > 0 ? (
        <p className="text-xs text-muted">
          {t("basis", {
            orders: [
              ...new Set(decision.basis.map((row) => row.orderNumber)),
            ].join(", "),
          })}
        </p>
      ) : null}
    </section>
  );
}

/** The decision log, newest first. */
export function DecisionLog({
  items,
  isDone,
  canOpenOrders,
}: {
  readonly canOpenOrders: boolean;
  readonly items: readonly Decision[];
  readonly isDone: boolean;
}) {
  const t = useTranslations("Purchasing.automatic");
  const locale = useLocale();
  const format = useFormatter();
  if (items.length === 0)
    return <p className="text-sm text-muted">{t("emptyLog")}</p>;
  return (
    <>
      <ul className="divide-y divide-border rounded-md border border-border">
        {items.map((decision) => (
          <li key={decision.decisionId} className="space-y-1 p-3 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              {canOpenOrders ? (
                <Link
                  href={purchaseOrderPath(decision.orderId)}
                  className="font-mono font-medium text-text underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {decision.orderNumber}
                </Link>
              ) : (
                <span className="font-mono font-medium text-text">
                  {decision.orderNumber}
                </span>
              )}
              <span className="text-text">{decision.supplierName}</span>
              <DecisionBadge outcome={decision.outcome} />
              <span className="text-text tabular-nums">
                {moneyText(locale, decision.totalMinor, decision.currency)}
              </span>
              <span className="text-xs text-muted">
                {format.dateTime(decision.evaluatedAt, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </span>
            </p>
            <DecisionFacts decision={decision} />
          </li>
        ))}
      </ul>
      {isDone ? null : <p className="text-xs text-muted">{t("recentOnly")}</p>}
    </>
  );
}
