"use client";

import { CheckCircle2, Clock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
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

import type {
  AccessDataSource,
  AccessPendingApproval,
  AccessRefusal,
} from "./accessTypes";

function formatTimestamp(timestamp: number, locale: string, timezone?: string) {
  try {
    return new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toISOString();
  }
}

export interface AccessApprovalsTabProps {
  readonly approvals: readonly AccessPendingApproval[];
  readonly canManage: boolean;
  readonly timezone?: string;
  readonly dataSource: AccessDataSource;
  readonly formatRefusal: (refusal: AccessRefusal) => string;
}

export function AccessApprovalsTab({
  approvals,
  canManage,
  timezone,
  dataSource,
  formatRefusal,
}: AccessApprovalsTabProps) {
  const t = useTranslations("Access");
  const locale = useLocale();

  const [decisionTarget, setDecisionTarget] = useState<{
    readonly approval: AccessPendingApproval;
    readonly decision: "APPROVED" | "REJECTED";
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const completion = useRef<DialogCompletionHandle>(null);

  const handleConfirm = async () => {
    if (!decisionTarget || pending) return;
    setPending(true);
    setError(null);
    const result = await dataSource.decideApproval({
      approvalId: decisionTarget.approval.id,
      decision: decisionTarget.decision,
    });
    setPending(false);

    if (!result.ok) {
      setError(formatRefusal(result));
      return;
    }

    setDecisionTarget(null);
    setError(null);
  };

  return (
    <Panel as="section" className="space-y-4">
      <SectionHeader
        title={t("approvals.heading")}
        description={t("approvals.summary")}
      />

      {approvals.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 />}
          title={t("approvals.emptyTitle")}
          body={t("approvals.emptyBody")}
        />
      ) : (
        <TableScroller label={t("approvals.tableLabel")}>
          <Table scroll={false} className="min-w-[46rem]">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("approvals.columns.request")}
                </TableHead>
                <TableHead scope="col">
                  {t("approvals.columns.details")}
                </TableHead>
                <TableHead scope="col">
                  {t("approvals.columns.requestedBy")}
                </TableHead>
                <TableHead scope="col">
                  {t("approvals.columns.expires")}
                </TableHead>
                <TableHead scope="col">
                  {t("approvals.columns.actions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {approvals.map((approval) => (
                <TableRow
                  key={approval.id}
                  data-testid={`access-approval-row-${approval.id}`}
                >
                  <TableCell wrap>
                    <div className="space-y-1">
                      <StatusBadge
                        tone="pending"
                        label={t(`approvals.kind.${approval.kind}`)}
                      />
                      <p className="text-sm font-medium text-text">
                        {t("approvals.roleLabel", { name: approval.roleName })}
                      </p>
                      {approval.targetDisplayName ? (
                        <p className="text-xs text-muted">
                          {t("approvals.targetMember", {
                            name: approval.targetDisplayName,
                          })}
                        </p>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell wrap>
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-muted">
                        {t("approvals.addedPermissions")}
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {approval.addedCodes.map((code) => (
                          <StatusBadge key={code} tone="danger" label={code} />
                        ))}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell wrap>{approval.requestedByName}</TableCell>
                  <TableCell wrap>
                    <span className="inline-flex items-center gap-1 text-xs text-muted">
                      <Clock aria-hidden="true" className="size-3.5" />
                      <time
                        dateTime={new Date(approval.expiresAt).toISOString()}
                      >
                        {formatTimestamp(approval.expiresAt, locale, timezone)}
                      </time>
                    </span>
                  </TableCell>
                  <TableCell wrap>
                    {canManage ? (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={!approval.canApprove}
                            onClick={() => {
                              setError(null);
                              setDecisionTarget({
                                approval,
                                decision: "APPROVED",
                              });
                            }}
                          >
                            {t("approvals.approveButton")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setError(null);
                              setDecisionTarget({
                                approval,
                                decision: "REJECTED",
                              });
                            }}
                          >
                            {t("approvals.rejectButton")}
                          </Button>
                        </div>
                        {!approval.canApprove ? (
                          <p className="text-xs text-muted">
                            {t("approvals.selfApprovalDisabled")}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroller>
      )}

      <ConfirmDialog
        open={decisionTarget !== null}
        onOpenChange={(next) => {
          if (!next && !pending) {
            setDecisionTarget(null);
            setError(null);
          }
        }}
        completionRef={completion}
        tone={
          decisionTarget?.decision === "REJECTED" ? "destructive" : "default"
        }
        title={t(
          decisionTarget?.decision === "REJECTED"
            ? "approvals.rejectDialogTitle"
            : "approvals.approveDialogTitle",
        )}
        description={
          decisionTarget
            ? t(
                decisionTarget.decision === "REJECTED"
                  ? "approvals.rejectDialogDescription"
                  : "approvals.approveDialogDescription",
                {
                  kind: t(`approvals.kind.${decisionTarget.approval.kind}`),
                  role: decisionTarget.approval.roleName,
                },
              )
            : undefined
        }
        cancelLabel={t("roles.cancel")}
        closeLabel={t("roles.close")}
        confirmLabel={t(
          decisionTarget?.decision === "REJECTED"
            ? "approvals.rejectConfirm"
            : "approvals.approveConfirm",
        )}
        pendingLabel={t(
          decisionTarget?.decision === "REJECTED"
            ? "approvals.rejecting"
            : "approvals.approving",
        )}
        pending={pending}
        error={error}
        onConfirm={() => void handleConfirm()}
        testId="access-approval-decision-dialog"
      />
    </Panel>
  );
}
