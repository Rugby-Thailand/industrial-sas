"use client";

import { useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { CustomerGate } from "@/features/customers/customerAccess";
import { Link } from "@/i18n/navigation";
import { GroupContactsSection } from "./GroupContactsSection";
import { GroupHeader } from "./GroupHeader";
import { GroupManageSection } from "./GroupManageSection";
import { GroupPageFrame } from "./GroupPageFrame";
import { GroupQuestionsSection } from "./GroupQuestionsSection";
import {
  CUSTOMER_LINE_PATH,
  CUSTOMER_LINE_SETTINGS_PATH,
  customerLineRefs,
  type LineGroup,
  type LinePrimaryConnectionSummary,
  type LineViewer,
} from "./lineApi";
import { useLineViewer } from "./lineShared";
import { PendingApprovalSection } from "./PendingApprovalSection";
import { useGroupStateTransition } from "./useGroupStateTransition";

interface CustomerLineGroupProps {
  readonly groupId: string;
  /** From `?customerId=`: the proposed link and the customer inbox to go Back to. */
  readonly suggestedCustomerId?: string | undefined;
}

export function CustomerLineGroup({
  groupId,
  suggestedCustomerId,
}: CustomerLineGroupProps) {
  const t = useTranslations("CustomerLine");
  return (
    <CustomerGate
      loadingLabel={t("loadingGroup")}
      frame={<GroupPageFrame customerId={suggestedCustomerId} />}
    >
      <CustomerLineGroupBody
        key={groupId}
        groupId={groupId}
        suggestedCustomerId={suggestedCustomerId}
      />
    </CustomerGate>
  );
}

function CustomerLineGroupBody({
  groupId,
  suggestedCustomerId,
}: CustomerLineGroupProps) {
  const t = useTranslations("CustomerLine");
  const { loading, deniedRequestId, viewer } = useLineViewer();

  if (viewer?.canRead) {
    return (
      <CustomerLineGroupQuery
        groupId={groupId}
        suggestedCustomerId={suggestedCustomerId}
        viewer={viewer}
      />
    );
  }

  return (
    <GroupPageFrame customerId={suggestedCustomerId}>
      {loading ? (
        <LedgerPanelStatus
          state={{ kind: "LOADING" }}
          label={t("loadingGroup")}
        />
      ) : deniedRequestId !== null ? (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: deniedRequestId }}
        />
      ) : (
        <Notice
          tone="danger"
          role="alert"
          title={t("accessDeniedTitle")}
          body={t("accessDeniedBody")}
          testId="customer-line-denied"
        />
      )}
    </GroupPageFrame>
  );
}

function CustomerLineGroupQuery({
  groupId,
  suggestedCustomerId,
  viewer,
}: CustomerLineGroupProps & { readonly viewer: LineViewer }) {
  const t = useTranslations("CustomerLine");
  const transition = useGroupStateTransition(groupId, suggestedCustomerId);
  const groupOutcome = useQuery(customerLineRefs.getGroup, { groupId });
  const connectionOutcome = useQuery(
    customerLineRefs.getPrimaryConnectionSummary,
    {},
  );
  const connection = connectionOutcome?.ok
    ? connectionOutcome.value
    : undefined;

  if (
    groupOutcome === undefined ||
    (groupOutcome.ok &&
      groupOutcome.value === null &&
      (transition.busy || transition.redirecting))
  ) {
    return (
      <GroupPageFrame customerId={suggestedCustomerId}>
        <LedgerPanelStatus
          state={{ kind: "LOADING" }}
          label={t("loadingGroup")}
        />
      </GroupPageFrame>
    );
  }

  if (!groupOutcome.ok) {
    return (
      <GroupPageFrame customerId={suggestedCustomerId}>
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: groupOutcome.denial.requestId }}
        />
      </GroupPageFrame>
    );
  }

  if (groupOutcome.value === null) {
    return (
      <GroupPageFrame
        customerId={suggestedCustomerId}
        title={t("groupNotFoundTitle")}
      >
        <Notice
          tone="warning"
          title={t("groupNotFoundTitle")}
          body={t("groupNotFoundBody")}
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={CUSTOMER_LINE_PATH}>{t("viewAllGroups")}</Link>
            </Button>
          }
          testId="line-group-not-found"
        />
      </GroupPageFrame>
    );
  }

  return (
    <CustomerLineGroupContent
      group={groupOutcome.value}
      suggestedCustomerId={suggestedCustomerId}
      connection={connection}
      viewer={viewer}
      transition={transition}
    />
  );
}

function CustomerLineGroupContent({
  group,
  suggestedCustomerId,
  connection,
  viewer,
  transition,
}: {
  readonly group: LineGroup;
  readonly suggestedCustomerId?: string | undefined;
  readonly connection: LinePrimaryConnectionSummary | null | undefined;
  readonly viewer: LineViewer;
  readonly transition: ReturnType<typeof useGroupStateTransition>;
}) {
  const t = useTranslations("CustomerLine");
  const oaReady = connection?.state === "active";
  const providerLeft = group.providerDeparture === "left";
  const ignored =
    group.state === "disconnected" &&
    !group.customerId &&
    !group.providerDeparture;

  return (
    <div className="space-y-4">
      <GroupHeader
        group={group}
        suggestedCustomerId={suggestedCustomerId}
        connection={connection}
        viewer={viewer}
        ignored={ignored}
        stateBusy={transition.busy}
        onStateTransition={transition.run}
      />

      <ErrorNotice message={transition.error} />

      <ConnectionNotice
        connection={connection}
        canManageConnection={viewer.canManageConnection}
      />

      {group.state === "pending" ? (
        <div className="space-y-4">
          <Notice
            tone="warning"
            title={t("pendingNoticeTitle")}
            body={t("pendingNoticeBody")}
            testId="line-group-pending-notice"
          />
          {viewer.canManageGroups ? (
            <PendingApprovalSection
              key={suggestedCustomerId}
              group={group}
              oaReady={oaReady}
              initialCustomerId={suggestedCustomerId ?? ""}
            />
          ) : null}
        </div>
      ) : (
        <div className="space-y-4">
          {group.state === "paused" ? (
            <Notice
              tone="warning"
              title={t("pausedNoticeTitle")}
              body={t("pausedNoticeBody")}
              testId="line-group-paused-notice"
            />
          ) : null}
          {group.state === "disconnected" ? (
            <Notice
              tone="muted"
              title={t(
                ignored ? "groupState.ignored" : "disconnectedNoticeTitle",
              )}
              body={
                group.providerDeparture === "left"
                  ? t("providerLeftNoticeBody")
                  : group.providerDeparture === "failed"
                    ? t("providerFailedNoticeBody")
                    : ignored
                      ? t("ignoredNoticeBody")
                      : t("disconnectedNoticeBody")
              }
              testId="line-group-disconnected-notice"
            />
          ) : null}

          {group.customerId ? (
            <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <GroupQuestionsSection
                group={group}
                oaReady={oaReady}
                canSend={viewer.canSend}
                retired={transition.redirecting}
              />
              <GroupContactsSection
                groupId={group._id}
                canManageGroups={
                  viewer.canManageGroups &&
                  group.state !== "disconnected" &&
                  !providerLeft
                }
              />
            </div>
          ) : null}
        </div>
      )}

      <GroupManageSection
        group={group}
        canManageGroups={viewer.canManageGroups}
        oaConnected={connection != null && connection.state !== "disconnected"}
        stateBusy={transition.busy}
        stateError={transition.error}
        onStateTransition={transition.run}
        onClearStateError={transition.clearError}
      />
    </div>
  );
}

function ConnectionNotice({
  connection,
  canManageConnection,
}: {
  readonly connection: LinePrimaryConnectionSummary | null | undefined;
  readonly canManageConnection: boolean;
}) {
  const t = useTranslations("CustomerLine");
  const copy =
    connection === null
      ? (["oaMissingTitle", "oaMissingBody"] as const)
      : connection?.state === "disconnected"
        ? (["oaDisconnectedTitle", "oaDisconnectedBody"] as const)
        : connection?.state !== "setup"
          ? null
          : connection.intakeActiveDuringSetup
            ? (["oaSetupRotationTitle", "oaSetupRotationBody"] as const)
            : (["oaSetupTitle", "oaSetupBody"] as const);
  if (copy === null) return null;
  return (
    <Notice
      tone="warning"
      title={t(copy[0])}
      body={t(copy[1])}
      action={
        canManageConnection ? (
          <Button asChild size="sm" variant="outline">
            <Link href={CUSTOMER_LINE_SETTINGS_PATH}>{t("openSettings")}</Link>
          </Button>
        ) : undefined
      }
    />
  );
}
