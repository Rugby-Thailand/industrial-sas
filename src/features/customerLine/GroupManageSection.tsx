"use client";

import { useMutation } from "convex/react";
import { RefreshCw, Unlink } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import {
  customerLineRefs,
  normalizeLineErrorCode,
  readLineWriteOutcome,
  type LineGroup,
} from "./lineApi";
import type { GroupStateTransition } from "./useGroupStateTransition";

/**
 * Change customer and Disconnect (Ignore join while pending), below the
 * conversation. The dialogs stay mounted when the group leaves a state that
 * shows the buttons, so a successful write still closes its dialog.
 */
export function GroupManageSection({
  group,
  canManageGroups,
  oaConnected,
  stateBusy,
  stateError,
  onStateTransition,
  onClearStateError,
}: {
  readonly group: LineGroup;
  readonly canManageGroups: boolean;
  readonly oaConnected: boolean;
  readonly stateBusy: boolean;
  readonly stateError: string | null;
  readonly onStateTransition: GroupStateTransition;
  readonly onClearStateError: () => void;
}) {
  const t = useTranslations("CustomerLine");
  const setGroupState = useMutation(customerLineRefs.setGroupState);
  const disconnectOperation = useAsyncOperation({
    scope: `customer-line-group-disconnect:${group._id}`,
    describeError: (code) => t(`errors.${normalizeLineErrorCode(code)}`),
    navigation: "write",
  });
  const [changeCustomerOpen, setChangeCustomerOpen] = useState(false);
  const [changeCustomerVersion, setChangeCustomerVersion] = useState(
    group.version,
  );
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnectTarget, setDisconnectTarget] = useState({
    name: group.name,
    version: group.version,
    ignoreJoin: group.state === "pending",
  });
  const [disconnectError, setDisconnectError] = useState<string | null>(null);

  const providerLeft = group.providerDeparture === "left";
  const manageable =
    canManageGroups && !providerLeft && group.state !== "disconnected";
  const canChangeCustomer =
    group.state === "active" || group.state === "paused";

  async function confirmDisconnect() {
    if (disconnectOperation.busy) return;
    setDisconnectError(null);
    await disconnectOperation.run(
      async () =>
        setGroupState({
          groupId: group._id,
          expectedVersion: disconnectTarget.version,
          state: "disconnected",
        }),
      (outcome) => {
        const result = readLineWriteOutcome(outcome);
        if (!result.ok) {
          setDisconnectError(t(`errors.${result.code}`));
        } else {
          disconnectOperation.complete(() => setDisconnectOpen(false));
        }
      },
    );
  }

  return (
    <>
      {manageable ? (
        <Panel
          as="section"
          className="space-y-3"
          data-testid="line-group-manage"
        >
          <SectionHeader title={t("manageGroupTitle")} />
          <div className="flex flex-wrap items-center gap-2">
            {canChangeCustomer ? (
              <Button
                type="button"
                variant="outline"
                disabled={!oaConnected || stateBusy}
                onClick={() => {
                  onClearStateError();
                  setChangeCustomerVersion(group.version);
                  setChangeCustomerOpen(true);
                }}
                data-testid="line-group-change-customer"
              >
                <RefreshCw aria-hidden="true" className="size-4" />
                {t("changeGroupCustomer")}
              </Button>
            ) : null}
            <Button
              type="button"
              variant={group.state === "pending" ? "ghost" : "outline"}
              disabled={stateBusy}
              onClick={() => {
                setDisconnectError(null);
                setDisconnectTarget({
                  name: group.name,
                  version: group.version,
                  ignoreJoin: group.state === "pending",
                });
                setDisconnectOpen(true);
              }}
              data-testid="line-group-disconnect"
            >
              <Unlink aria-hidden="true" className="size-4" />
              {t(group.state === "pending" ? "ignoreJoin" : "disconnectGroup")}
            </Button>
          </div>
        </Panel>
      ) : null}

      <ConfirmDialog
        open={changeCustomerOpen}
        onOpenChange={setChangeCustomerOpen}
        title={t("changeGroupCustomerTitle", { group: group.name })}
        description={t("changeGroupCustomerBody", {
          customer: group.customerName ?? t("approveCustomerLabel"),
        })}
        error={
          changeCustomerVersion === group.version
            ? stateError
            : t("groupConfirmationChanged")
        }
        cancelLabel={t("cancel")}
        confirmLabel={t("changeGroupCustomerConfirm")}
        confirmDisabled={
          changeCustomerVersion !== group.version ||
          providerLeft ||
          !oaConnected
        }
        pendingLabel={t("requestingReapproval")}
        pending={stateBusy}
        onConfirm={() =>
          void onStateTransition(changeCustomerVersion, "pending", false, () =>
            setChangeCustomerOpen(false),
          )
        }
        testId="line-group-change-customer-dialog"
      />

      <ConfirmDialog
        open={disconnectOpen}
        onOpenChange={setDisconnectOpen}
        title={t(
          disconnectTarget.ignoreJoin
            ? "ignoreJoinTitle"
            : "disconnectGroupTitle",
          { name: disconnectTarget.name },
        )}
        description={t(
          disconnectTarget.ignoreJoin
            ? "ignoreJoinBody"
            : "disconnectGroupBody",
        )}
        error={
          disconnectTarget.version === group.version
            ? (disconnectError ?? (disconnectOperation.error || null))
            : t("groupConfirmationChanged")
        }
        confirmDisabled={
          disconnectTarget.version !== group.version || providerLeft
        }
        cancelLabel={t("cancel")}
        confirmLabel={t(
          disconnectTarget.ignoreJoin ? "ignoreJoin" : "disconnectGroupConfirm",
        )}
        pendingLabel={t(
          disconnectTarget.ignoreJoin ? "ignoringJoin" : "disconnectingGroup",
        )}
        tone="destructive"
        pending={disconnectOperation.busy}
        onConfirm={() => void confirmDisconnect()}
        testId="line-group-disconnect-dialog"
      />
    </>
  );
}
