"use client";

import { CheckCircle2, Hourglass } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
import { useHrCan } from "@/components/providers/HrAccessProvider";
import { newlyOpened } from "../../../convex/model/authorization/sensitiveAreas";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { TextLink } from "@/components/ui/TextLink";
import { keepWords } from "@/features/hr";
import { DEFAULT_TIME_ZONE } from "@/i18n/routing";
import { formatDateTime } from "@/lib/dateFormat";
import { HR_CODES, ROUTES } from "@/lib/navigation";

import type { Approval } from "./accessData";
import { codeLabels } from "./codeLabels";
import { roleLabel } from "./roleLabel";
import { useAccessWrite } from "./useAccessWrite";

/** What waits for a second administrator, and what agreeing would open. */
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

  if (approvals.length === 0 && target === null)
    return (
      <EmptyState
        compact
        icon={<CheckCircle2 />}
        title={t("approvals.emptyTitle")}
      />
    );
  return (
    <div className="max-w-3xl">
      <ul
        className="divide-y divide-border"
        aria-label={t("approvals.tableLabel")}
      >
        {approvals.map((approval) => (
          <li
            key={approval._id}
            className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-1 py-3"
            data-testid={`access-approval-row-${approval._id}`}
          >
            <div className="flex min-w-0 flex-[1_1_16rem] gap-3">
              <Hourglass
                aria-hidden="true"
                className="mt-0.5 size-5 shrink-0 text-pending"
              />
              <div className="min-w-0 text-sm leading-6">
                <p className="font-semibold text-text">
                  {[approval.targetMemberName, nameOf(approval)]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {newlyOpened([], approval.addedCodes).map((area) => (
                  <p key={area} className="text-text">
                    {keepWords(t(`opens.${area}`))}
                  </p>
                ))}
                <ul className="text-xs leading-5 text-muted">
                  {codeLabels(approval.addedCodes, t).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                <p className="text-xs leading-5 text-muted">
                  {t("approvals.by", { name: approval.requestedByName })}
                  {" · "}
                  <time dateTime={new Date(approval.expiresAt).toISOString()}>
                    {t("approvals.until", {
                      time: formatDateTime(
                        approval.expiresAt,
                        locale,
                        DEFAULT_TIME_ZONE,
                      ),
                    })}
                  </time>
                </p>
                {canManage && approval.blockedBy ? (
                  <p className="text-xs leading-5 text-muted">
                    {t(`approvals.blockedBy.${approval.blockedBy}`)}
                  </p>
                ) : null}
              </div>
            </div>
            {canManage ? (
              <div className="ml-8 flex gap-2 sm:ml-0">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => open(approval, "REJECT")}
                >
                  {t("approvals.rejectButton")}
                </Button>
                <Button
                  type="button"
                  disabled={!approval.canApprove}
                  onClick={() => open(approval, "APPROVE")}
                >
                  {t("approvals.approveButton")}
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {/* The page is part of HR, which not every administrator can open. */}
      {canOpenHr ? (
        <TextLink href={ROUTES.hrApprovals}>{t("approvals.seeAll")}</TextLink>
      ) : null}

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
    </div>
  );
}
