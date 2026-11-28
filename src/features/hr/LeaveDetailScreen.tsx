"use client";

import { useWorkflowStep } from "@/hooks/useWorkflowStep";

import { useQuery } from "convex/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";
import { formatDateTime } from "./format";
import { HrGate, HrInlineError, HrQueryState, SectionTitle } from "./HrShared";
import {
  LeaveCancel,
  LeaveForm,
  LeaveRequestCard,
  type LeaveRequest,
} from "./LeaveScreen";

export function HrLeaveDetailScreen({
  requestId,
}: {
  readonly requestId: string;
}) {
  const t = useTranslations("Hr.leave");
  const identity = useHrAccess().identityKey;
  return (
    <>
      <PageHeader
        title={t("requests")}
        breadcrumbs={[{ label: t("title"), href: "/hr/leave" }]}
      />
      <HrGate code={HR_CODES.self}>
        <LeaveDetail key={`${identity}:${requestId}`} requestId={requestId} />
      </HrGate>
    </>
  );
}
function LeaveDetail({ requestId }: { readonly requestId: string }) {
  const t = useTranslations("Hr.leave");
  const outcome = useQuery(hrRefs.leaveSelfDetail, {
    leaveRequestId: requestId,
  });
  return (
    <HrQueryState outcome={outcome}>
      {() =>
        outcome?.ok ? (
          outcome.value.ok ? (
            <div className="space-y-6">
              <ReturnedEdit request={outcome.value.item} />
              {/* A returned request keeps its submitted receipt below the correction. */}
              <LeaveRequestCard
                request={outcome.value.item}
                actions={
                  <LeaveCancel
                    request={outcome.value.item}
                    today={outcome.value.today}
                  />
                }
              />
              {outcome.value.revisions.length ? (
                <Panel className="space-y-4">
                  <SectionTitle>{t("revisions")}</SectionTitle>
                  {outcome.value.revisions.map((revision) => (
                    <details key={revision.version}>
                      <summary className="min-h-touch cursor-pointer text-sm font-semibold text-text">
                        {t("revision", { version: revision.version })}
                      </summary>
                      <LeaveRequestCard
                        request={{
                          ...revision.snapshot,
                          _id: requestId,
                        }}
                      />
                      <ul className="flex flex-wrap gap-3 text-sm text-muted">
                        {revision.snapshot.dates.map((date) => (
                          <li key={date}>
                            <time dateTime={date}>{date}</time>
                          </li>
                        ))}
                      </ul>
                    </details>
                  ))}
                </Panel>
              ) : null}
            </div>
          ) : (
            <HrInlineError code={outcome.value.code} />
          )
        ) : null
      }
    </HrQueryState>
  );
}
function ReturnedEdit({ request }: { readonly request: LeaveRequest }) {
  const t = useTranslations("Hr.leave");
  const locale = useLocale();
  const timezone = useHrAccess().timezone ?? "Asia/Bangkok";
  const [opened, setOpened] = useState<LeaveRequest | null>(null);
  const [retirement, retire] = useState(0);
  const remarkId = useId();
  const editButton = useRef<HTMLButtonElement>(null);
  const returnedStatus = request.status === "RETURNED";
  const editor = useWorkflowStep(
    "leaveReturnedEdit",
    `hr-leave-returned:${request._id}`,
    returnedStatus || opened !== null,
    () => {
      setOpened(null);
      editButton.current?.focus();
    },
    { revocationEpoch: retirement },
  );
  const editing = editor.active;
  const baseline = opened ?? request;
  if (editing && opened === null) setOpened(request);
  const changed = !returnedStatus || baseline.version !== request.version;
  const reason = useRef<HTMLTextAreaElement>(null);
  // The reviewer's latest return explains what to change before resubmitting.
  const returned = [...baseline.history]
    .reverse()
    .find((entry) => entry.action === "RETURNED");
  useEffect(() => {
    if (editing) reason.current?.focus();
  }, [editing]);
  if (!returnedStatus && !editing) return null;
  return (
    <div className="space-y-4">
      <Notice
        tone="warning"
        layout="panel"
        title={t(changed ? "returnedChanged" : "returnedTitle")}
        testId="hr-leave-returned"
        action={
          <Button
            ref={editButton}
            variant={editing ? "outline" : "default"}
            onClick={() => {
              if (editing) editor.back();
              else editor.enter();
            }}
          >
            {t(editing ? "discardEdit" : "editReturned")}
          </Button>
        }
      >
        <p className="text-xs font-semibold text-muted">
          {t("returnedRemark")}
        </p>
        <p
          id={remarkId}
          className="text-sm wrap-anywhere whitespace-pre-wrap text-text"
        >
          {returned?.reason ?? t("returnedNoRemark")}
        </p>
        {returned ? (
          <time
            dateTime={new Date(returned.at).toISOString()}
            className="text-xs text-muted"
          >
            {formatDateTime(returned.at, locale, timezone)}
          </time>
        ) : null}
      </Notice>
      {editing ? (
        <LeaveForm
          employeeId={baseline.employeeId}
          retained={baseline}
          reasonRef={reason}
          reasonDescriptionId={remarkId}
          sourceChanged={changed}
          onSaved={() =>
            editor.complete(() => retire((current) => current + 1))
          }
          types={[
            "ANNUAL",
            "SICK",
            "PERSONAL",
            "MATERNITY",
            "SPOUSE",
            "NEWBORN_CARE",
            "STERILIZATION",
            "MILITARY",
            "TRAINING",
          ]}
        />
      ) : null}
    </div>
  );
}
