"use client";

import { Building2, Pause, Play, RefreshCw } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/PageHeader";
import { Link } from "@/i18n/navigation";
import { customerPath } from "@/lib/navigation";
import { groupBackFallback } from "./GroupPageFrame";
import type {
  LineGroup,
  LinePrimaryConnectionSummary,
  LineViewer,
} from "./lineApi";
import { GroupStateBadge, ProviderDepartureBadge } from "./lineShared";
import type { GroupStateTransition } from "./useGroupStateTransition";

/**
 * Title, status and at most two actions: the customer link and the one state
 * change for this group. Rarer changes live in `GroupManageSection`.
 */
export function GroupHeader({
  group,
  suggestedCustomerId,
  connection,
  viewer,
  ignored,
  stateBusy,
  onStateTransition,
}: {
  readonly group: LineGroup;
  readonly suggestedCustomerId?: string | undefined;
  readonly connection: LinePrimaryConnectionSummary | null | undefined;
  readonly viewer: LineViewer;
  readonly ignored: boolean;
  readonly stateBusy: boolean;
  readonly onStateTransition: GroupStateTransition;
}) {
  const t = useTranslations("CustomerLine");
  const format = useFormatter();
  const oaReady = connection?.state === "active";
  const oaConnected = connection != null && connection.state !== "disconnected";
  const canChangeState =
    viewer.canManageGroups && group.providerDeparture !== "left";

  return (
    <PageHeader
      title={group.name}
      backFallbackHref={groupBackFallback(suggestedCustomerId)}
      meta={
        <>
          <span role="status">
            <GroupStateBadge state={group.state} ignored={ignored} />
          </span>
          {group.providerDeparture ? (
            <ProviderDepartureBadge departure={group.providerDeparture} />
          ) : null}
          {group.customerId && group.customerName ? (
            <Link
              href={customerPath(group.customerId)}
              className="font-medium text-link hover:underline focus-visible:outline-2 focus-visible:outline-link"
            >
              {group.customerName}
            </Link>
          ) : connection ? (
            <span>
              {connection.name} ·{" "}
              <span className="font-mono">{connection.basicId}</span>
            </span>
          ) : null}
          {group.state === "pending" ? (
            <span className="tabular-nums">
              {t("joinedAt", {
                time: format.dateTime(group.lastActivityAt, {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
              })}
            </span>
          ) : null}
        </>
      }
    >
      {group.customerId ? (
        <Button asChild variant="outline">
          <Link
            href={customerPath(group.customerId)}
            data-testid="line-group-open-customer"
          >
            <Building2 aria-hidden="true" className="size-4" />
            {t("viewCustomer")}
          </Link>
        </Button>
      ) : null}
      {canChangeState && group.state === "active" ? (
        <Button
          type="button"
          variant="outline"
          pending={stateBusy}
          pendingLabel={t("pausingGroup")}
          onClick={() => void onStateTransition(group.version, "paused")}
          data-testid="line-group-pause"
        >
          <Pause aria-hidden="true" className="size-4" />
          {t("pauseGroup")}
        </Button>
      ) : null}
      {canChangeState && group.state === "paused" ? (
        <Button
          type="button"
          variant="outline"
          disabled={!oaReady}
          pending={stateBusy}
          pendingLabel={t("resumingGroup")}
          onClick={() => void onStateTransition(group.version, "active")}
          data-testid="line-group-resume"
        >
          <Play aria-hidden="true" className="size-4" />
          {t("resumeGroup")}
        </Button>
      ) : null}
      {canChangeState && group.state === "disconnected" ? (
        <Button
          type="button"
          variant="outline"
          disabled={!oaConnected}
          pending={stateBusy}
          pendingLabel={t("requestingReapproval")}
          onClick={() =>
            void onStateTransition(
              group.version,
              "pending",
              group.customerId === undefined,
            )
          }
          data-testid="line-group-reapprove"
        >
          <RefreshCw aria-hidden="true" className="size-4" />
          {t(
            group.customerId === undefined
              ? "reviewIgnoredJoin"
              : "requestReapproval",
          )}
        </Button>
      ) : null}
    </PageHeader>
  );
}
