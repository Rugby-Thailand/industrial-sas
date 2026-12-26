"use client";

import type { FunctionReturnType } from "convex/server";
import { CheckCircle2, Clock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
import { useHrCan } from "@/components/providers/HrAccessProvider";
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
import { TextLink } from "@/components/ui/TextLink";
import { DEFAULT_TIME_ZONE } from "@/i18n/routing";
import { formatDateTime } from "@/lib/dateFormat";
import { HR_CODES, ROUTES } from "@/lib/navigation";

import { roleLabel } from "./roleLabel";
import { useAccessWrite } from "./useAccessWrite";

type Approval = Extract<
  FunctionReturnType<typeof api.authorization.roles.listPendingApprovals>,
  { ok: true }
>["value"]["approvals"][number];

export function AccessApprovalsTab({
  approvals,
  canManage,
}: {
  readonly approvals: readonly Approval[];
  readonly canManage: boolean;
}) {
  const t = useTranslations("Access");
  const locale = useLocale();
  const canOpenHr = useHrCan(HR_CODES.self);
  const [target, setTarget] = useState<{
    readonly approval: Approval;
    readonly decision: "APPROVE" | "REJECT";
  } | null>(null);
  const decide = useAccessWrite(
    api.authorization.roles.decideApproval,
    "approval",
  );
  const completion = useRef<DialogCompletionHandle>(null);
  const reject = target?.decision === "REJECT";

  const nameOf = ({ role }: Approval) => (role ? roleLabel(role, t) : "");
  const open = (approval: Approval, decision: "APPROVE" | "REJECT") => {
    decide.setError("");
    setTarget({ approval, decision });
  };
  const confirm = () => {
    if (!target || decide.busy) return;
    void decide.send(
      { approvalId: target.approval._id, decision: target.decision },
      () =>
        decide.complete(() =>
          completion.current?.complete(() => setTarget(null)),
        ),
    );
  };

  return (
    <Panel as="section" className="space-y-4">
      <SectionHeader
        title={t("approvals.heading")}
        helpText={t("approvals.summary")}
        actions={
          // The page is part of HR, which not every administrator can open.
          canOpenHr ? (
            <TextLink href={ROUTES.hrApprovals}>
              {t("approvals.seeAll")}
            </TextLink>
          ) : undefined
        }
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
                  key={approval._id}
                  data-testid={`access-approval-row-${approval._id}`}
                >
                  <TableCell wrap>
                    <div className="space-y-1">
                      <StatusBadge
                        tone="pending"
                        label={t(`approvals.kind.${approval.kind}`)}
                      />
                      <p className="text-sm font-medium text-text">
                        {t("approvals.roleLabel", { name: nameOf(approval) })}
                      </p>
                      {approval.targetMemberName ? (
                        <p className="text-xs text-muted">
                          {t("approvals.targetMember", {
                            name: approval.targetMemberName,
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
                        {formatDateTime(
                          approval.expiresAt,
                          locale,
                          DEFAULT_TIME_ZONE,
                        )}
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
                            onClick={() => open(approval, "APPROVE")}
                          >
                            {t("approvals.approveButton")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => open(approval, "REJECT")}
                          >
                            {t("approvals.rejectButton")}
                          </Button>
                        </div>
                        {approval.blockedBy ? (
                          <p className="text-xs text-muted">
                            {t(`approvals.blockedBy.${approval.blockedBy}`)}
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
        open={target !== null}
        onOpenChange={(next) => {
          if (!next) setTarget(null);
        }}
        completionRef={completion}
        tone={reject ? "destructive" : "default"}
        title={t(
          reject
            ? "approvals.rejectDialogTitle"
            : "approvals.approveDialogTitle",
        )}
        description={
          target
            ? t(
                reject
                  ? "approvals.rejectDialogDescription"
                  : "approvals.approveDialogDescription",
                {
                  kind: t(`approvals.kind.${target.approval.kind}`),
                  role: nameOf(target.approval),
                },
              )
            : undefined
        }
        cancelLabel={t("roles.cancel")}
        closeLabel={t("roles.close")}
        confirmLabel={t(
          reject ? "approvals.rejectConfirm" : "approvals.approveConfirm",
        )}
        pendingLabel={t(reject ? "approvals.rejecting" : "approvals.approving")}
        pending={decide.busy}
        error={decide.error || null}
        onConfirm={confirm}
        testId="access-approval-decision-dialog"
      />
    </Panel>
  );
}
