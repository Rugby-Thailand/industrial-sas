"use client";

import { Spinner } from "@/components/ui/spinner";

import { useMutation, useQuery } from "convex/react";
import { MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { DropdownMenu } from "radix-ui";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useBackDisclosure } from "@/hooks/useBackDisclosure";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { IconButton } from "@/components/ui/IconButton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { StatusReason } from "@/components/ui/StatusReason";
import { storageWriteMessage } from "./layoutActions";
import { storageReviewPath } from "@/lib/navigation";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { Link, useRouter } from "@/i18n/navigation";
import { Notice } from "@/components/ui/Notice";
import {
  storageLayoutRefs,
  type StorageLayoutStatus,
  type BuildingLifecycleImpact,
} from "@/lib/convex/storageLayoutApi";

const setupErrors = new Set([
  "STORAGE_STACK_REQUIRED",
  "RESERVED_BLOCK_COLOR_INVALID",
  "FLOOR_COUNT_INVALID",
  "FLOOR_SEQUENCE_INVALID",
  "DIMENSION_INVALID",
  "FLOOR_PLACEMENT_INVALID",
  "FLOOR_OUT_OF_BOUNDS",
  "RESERVED_BLOCK_COUNT_INVALID",
  "RESERVED_BLOCK_INVALID",
  "RESERVED_BLOCK_OUT_OF_BOUNDS",
  "RESERVED_BLOCKS_OVERLAP",
  "ZONE_DIMENSION_INVALID",
  "ZONE_OUT_OF_BOUNDS",
  "ZONE_OVERLAPS_RESERVED_SPACE",
  "ZONE_OVERLAPS_STORAGE_ZONE",
  "HANDLING_UNIT_DOES_NOT_FIT",
  "STACK_SEQUENCE_INVALID",
]);

export function BuildingStatusToggle({
  warehouseId,
  buildingId,
  code,
  status,
  sharedControl,
  showBadge = true,
  triggerVariant = "ghost",
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
  readonly code: string;
  readonly status: StorageLayoutStatus;
  readonly sharedControl?: {
    readonly loaded: boolean;
    readonly value:
      | { status: StorageLayoutStatus; version: number; blocked: boolean }
      | null
      | undefined;
  };
  /** List rows show a read-only badge beside the overflow menu; headers already show it in PageHeader meta. */
  readonly showBadge?: boolean;
  readonly triggerVariant?: "ghost" | "outline";
}) {
  const t = useTranslations("StorageLayouts");
  const router = useRouter();
  const workspace = useWorkspace();
  // The overflow menu is a Back-owned foreground: native Back dismisses it
  // before leaving the page, and its items consume that entry before their
  // successor (confirmation or Review route) runs.
  const [menuOpen, setMenuOpen] = useState(false);
  // Raised after losing the right to change status: retires the menu's and
  // confirmation's history entries so Forward cannot reopen them on regrant.
  const [revocation, setRevocation] = useState(0);
  const retirePending = useRef(false);
  const menu = useBackDisclosure(menuOpen, setMenuOpen, {
    revocationEpoch: revocation,
  });
  const trigger = useRef<HTMLButtonElement>(null);
  const modifiedReviewClick = useRef(false);
  const focusHost = useRef<HTMLElement | null>(null);
  const canChange =
    workspace.permissionsReady &&
    workspace.navigationPermissions.includes(
      "masterData.storageLayout.activate",
    );
  const result = useQuery(
    storageLayoutRefs.statusControl,
    !sharedControl && canChange && status !== "ARCHIVED"
      ? { warehouseId, buildingId }
      : "skip",
  );
  // The status action changes the whole building, so it always confirms with the
  // building name and how many addresses change (F14). Activation also shows
  // the server preflight before the command is offered (F15).
  // Keep the command and optimistic version that the manager actually reviewed.
  const [confirming, setConfirming] = useState<{
    readonly warehouseId: string;
    readonly buildingId: string;
    readonly status: StorageLayoutStatus;
    readonly version: number;
  } | null>(null);
  const impact = useQuery(
    storageLayoutRefs.lifecycleImpact,
    confirming ? { warehouseId, buildingId } : "skip",
  );
  const readiness = useQuery(
    storageLayoutRefs.readiness,
    confirming && confirming.status !== "ACTIVE"
      ? { warehouseId, buildingId }
      : "skip",
  );
  const activate = useMutation(storageLayoutRefs.activate);
  const returnToDraft = useMutation(storageLayoutRefs.returnToDraft);
  const operation = useAsyncOperation({
    scope: `storage-status:${warehouseId}:${buildingId}`,
    navigation: "write",
    describeError: (code) => code || "NETWORK_ERROR",
  });
  const [error, setError] = useState<{
    code: string;
    buildingId: string;
    warehouseId: string;
    version: number;
    status: StorageLayoutStatus;
    denied: boolean;
  }>();
  const control = sharedControl
    ? sharedControl.value
    : result?.ok
      ? result.value
      : undefined;
  const controlLoading = sharedControl
    ? !sharedControl.loaded
    : result === undefined;
  const current = control?.status ?? status;
  // Activation withdrawn, or the building archived elsewhere: no lifecycle UI.
  const readOnly = !canChange || current === "ARCHIVED";
  const reviewHref = storageReviewPath(buildingId);
  const active = current === "ACTIVE";
  const label = t(
    current === "ARCHIVED" ? "archived" : active ? "active" : "draft",
  );

  const reviewedActive = confirming ? confirming.status === "ACTIVE" : active;
  const reviewCurrent =
    confirming !== null &&
    confirming.warehouseId === warehouseId &&
    confirming.buildingId === buildingId &&
    confirming.status === current &&
    confirming.version === control?.version;

  async function change() {
    if (
      readOnly ||
      !confirming ||
      !reviewCurrent ||
      !control ||
      control.blocked ||
      operation.busy ||
      (impact?.ok &&
        (impact.value.capacityExceeded === true ||
          impact.value.canArchive === false))
    )
      return;
    setError(undefined);
    const { version, status } = confirming;
    const requestKey = `${reviewedActive ? "draft" : "activate"}:${version}`;
    await operation.run(
      async () => {
        try {
          const outcome = await (reviewedActive ? returnToDraft : activate)({
            warehouseId,
            buildingId,
            expectedVersion: version,
            requestId: operation.request(requestKey),
          });
          return { kind: "settled", outcome } as const;
        } catch {
          return { kind: "network" } as const;
        }
      },
      (result) => {
        // The outcome is reported beside the status actions, which stay the owner.
        operation.complete(() => setConfirming(null));
        if (result.kind === "network") {
          setError({
            buildingId,
            warehouseId,
            code: "NETWORK_ERROR",
            version,
            status,
            denied: false,
          });
          return;
        }
        const outcome = result.outcome;
        if (!outcome.ok) {
          setError({
            buildingId,
            warehouseId,
            code: outcome.denial.code,
            version,
            status,
            denied: true,
          });
        } else if (!outcome.value.written) {
          setError({
            buildingId,
            warehouseId,
            code: outcome.value.error.code,
            version,
            status,
            denied: false,
          });
        } else {
          operation.clearRequests();
        }
      },
    );
  }

  const fallbackFocus = () => {
    // The trigger left (permission or status change): use the row or page
    // heading rather than dropping focus to the document body.
    const host = focusHost.current?.isConnected
      ? focusHost.current
      : document.querySelector<HTMLElement>("main");
    // A catalogue row's name link, a card's heading, or the page heading.
    return (
      host?.querySelector<HTMLElement>("[role=rowheader] a, h1, h2") ?? null
    );
  };
  const focusTarget = (target: HTMLElement | null) => {
    if (!target) return;
    if (target.tagName === "H1" || target.tagName === "H2")
      target.tabIndex = -1;
    target.focus();
  };
  // Losing the right to change status retires this control's foregrounds
  // through their own Back owners, so a later regrant cannot resurrect them.
  // A write already sent keeps its confirmation until the server answers.
  const retiringMenu = readOnly && menuOpen;
  const retiringConfirmation =
    readOnly && confirming !== null && !operation.busy;
  useEffect(() => {
    if (!retiringMenu && !retiringConfirmation) return;
    if (retiringMenu) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- an external grant/status change retires the menu through its Back owner
      setMenuOpen(false);
      requestAnimationFrame(() => {
        const focused = document.activeElement;
        if (!focused || focused === document.body || !focused.isConnected)
          focusTarget(fallbackFocus());
      });
    }
    if (retiringConfirmation) setConfirming(null);
    retirePending.current = true;
    // Only the retirement transitions matter; helpers read refs at call time.
  }, [retiringMenu, retiringConfirmation]);
  // Every transition into read-only retires this control's entries, also
  // ones already closed by Back that wait in Forward history, so a regrant
  // can never revive an old menu or confirmation.
  const wasReadOnly = useRef(readOnly);
  useEffect(() => {
    if (readOnly && !wasReadOnly.current) retirePending.current = true;
    wasReadOnly.current = readOnly;
  }, [readOnly]);
  // Once the open foregrounds have consumed their entries (Back), retire
  // them, so the now-Forward entries stay closed after a regrant.
  const retired = readOnly && !menuOpen && confirming === null;
  useEffect(() => {
    if (!retired || !retirePending.current) return;
    retirePending.current = false;
    setRevocation((epoch) => epoch + 1);
  }, [retired]);

  const confirmation = (
    <StatusConfirmation
      revocation={revocation}
      returnFocus={() =>
        trigger.current?.isConnected ? trigger.current : fallbackFocus()
      }
      focusTarget={focusTarget}
      onReview={(complete) => complete(() => router.push(reviewHref))}
      open={confirming !== null}
      onOpenChange={(open) => {
        setConfirming(
          open && control && !readOnly
            ? {
                warehouseId,
                buildingId,
                status: current,
                version: control.version,
              }
            : null,
        );
      }}
      active={reviewedActive}
      code={code}
      buildingId={buildingId}
      pending={operation.busy}
      onConfirm={() => void change()}
      stale={confirming !== null && !reviewCurrent}
      impact={impact?.ok ? impact.value : undefined}
      impactLoading={confirming !== null && impact === undefined}
      ready={
        !reviewCurrent
          ? false
          : reviewedActive
            ? true
            : readiness?.ok
              ? readiness.value.found === true &&
                readiness.value.ready === true &&
                readiness.value.version === control?.version
              : undefined
      }
    />
  );

  const badge = showBadge ? (
    <StatusBadge
      tone={active ? "success" : current === "DRAFT" ? "pending" : "muted"}
      label={label}
    />
  ) : null;
  if (readOnly) {
    // Same element tree as the editable control (badge, menu slot, reason
    // slot, confirmation), so the confirmation is never remounted: its Back
    // entry and pending protection survive losing the right to change status.
    return (
      <div className="contents" aria-busy={operation.busy}>
        {badge}
        {null}
        {null}
        {confirmation}
      </div>
    );
  }
  // A newer authoritative status makes the previous attempt's error obsolete.
  const failure =
    error?.buildingId === buildingId &&
    error?.warehouseId === warehouseId &&
    error?.version === control?.version &&
    error?.status === current
      ? error
      : undefined;
  const setupFailure =
    failure && !failure.denied && !active && setupErrors.has(failure.code);
  const message =
    failure?.code === "LAYOUT_CAPACITY_LIMIT"
      ? storageWriteMessage(t, failure.code)
      : failure
        ? t(
            failure.denied
              ? "statusAccessError"
              : failure.code === "LOCATION_OCCUPIED"
                ? "statusOccupied"
                : failure.code === "VERSION_CONFLICT"
                  ? "layoutChangedRetry"
                  : failure.code === "NETWORK_ERROR"
                    ? "statusNetworkError"
                    : setupFailure
                      ? "statusSetupError"
                      : "statusChangeFailed",
          )
        : control?.blocked
          ? t("statusOccupied")
          : !controlLoading && !control
            ? t("statusUnavailable")
            : undefined;
  const actionDisabled = operation.busy || !control || control.blocked;
  const openConfirmation = () => {
    if (!control || control.blocked || operation.busy) return;
    const review = {
      warehouseId,
      buildingId,
      status: current,
      version: control.version,
    };
    menu.complete(() => {
      // The confirmation's opener is the stable trigger, not the removed item.
      trigger.current?.focus();
      focusHost.current =
        trigger.current?.closest<HTMLElement>(
          "article, [role=row], header, main",
        ) ?? null;
      setConfirming(review);
    });
  };
  const openReview = (event: MouseEvent<HTMLAnchorElement>) => {
    // New-tab and download clicks keep browser behavior; the menu just closes.
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    )
      return;
    event.preventDefault();
    menu.complete(() => router.push(reviewHref));
  };
  return (
    <div
      className="relative z-10 flex min-h-touch items-center gap-2"
      aria-busy={operation.busy}
    >
      {badge}
      <DropdownMenu.Root
        open={menuOpen}
        onOpenChange={(next) => {
          // A pending write keeps its confirmation as the only foreground.
          if (next && operation.busy) return;
          if (next)
            focusHost.current =
              trigger.current?.closest<HTMLElement>(
                "article, [role=row], header, main",
              ) ?? null;
          menu.onOpenChange(next);
        }}
      >
        <DropdownMenu.Trigger asChild>
          {/* Never natively disabled: it must take focus back when a
              confirmation settles, while its items refuse duplicate writes. */}
          <IconButton
            ref={trigger}
            aria-disabled={operation.busy || undefined}
            variant={triggerVariant}
            label={t("layoutActions.buildingActions", { code })}
            className="text-muted hover:text-text"
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            className="z-50 min-w-52 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
          >
            <DropdownMenu.Item
              disabled={actionDisabled}
              onSelect={(event) => {
                // The disclosure, not Radix, closes the menu (one Back entry).
                event.preventDefault();
                openConfirmation();
              }}
              className="flex min-h-touch cursor-pointer items-center gap-2 rounded-md px-3 text-sm outline-none data-highlighted:bg-raised data-disabled:cursor-not-allowed data-disabled:text-disabled"
            >
              {active
                ? t("layoutActions.statusConfirmDraft")
                : t("layoutActions.statusConfirmActivate")}
            </DropdownMenu.Item>
            {!active ? (
              <DropdownMenu.Item
                asChild
                onSelect={(event) => {
                  if (!modifiedReviewClick.current) event.preventDefault();
                  modifiedReviewClick.current = false;
                }}
              >
                <Link
                  href={reviewHref}
                  onClickCapture={(event) => {
                    modifiedReviewClick.current =
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey ||
                      event.button !== 0;
                  }}
                  onClick={openReview}
                  className="flex min-h-touch cursor-pointer items-center gap-2 rounded-md px-3 text-sm outline-none data-highlighted:bg-raised"
                >
                  {t("review")}
                </Link>
              </DropdownMenu.Item>
            ) : null}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {operation.busy || controlLoading ? (
        <span
          className="flex size-11 shrink-0 items-center justify-center"
          role="status"
        >
          <Spinner className="size-4 text-muted" aria-hidden="true" />
          <span className="sr-only">
            {t(operation.busy ? "statusSaving" : "statusLoading")}
          </span>
        </span>
      ) : message ? (
        <StatusReason
          key={failure ? `error-${failure.code}` : "blocked"}
          label={
            setupFailure
              ? `${t("statusReviewSetup")} · ${code}`
              : t(failure ? "statusErrorLabel" : "statusReasonLabel", {
                  code,
                })
          }
          message={message}
          tone={failure || !control ? "error" : "locked"}
          href={setupFailure ? storageReviewPath(buildingId) : undefined}
          announce={!!failure}
        />
      ) : null}
      {confirmation}
    </div>
  );
}

function StatusConfirmation({
  revocation,
  returnFocus,
  focusTarget,
  onReview,
  open,
  onOpenChange,
  active,
  code,
  buildingId,
  pending,
  onConfirm,
  impact,
  impactLoading,
  ready,
  stale,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly active: boolean;
  readonly code: string;
  readonly buildingId: string;
  readonly pending: boolean;
  readonly onConfirm: () => void;
  readonly impact: BuildingLifecycleImpact | undefined;
  readonly impactLoading: boolean;
  readonly ready: boolean | undefined;
  /** The building changed in another session after this review opened. */
  readonly stale: boolean;
  readonly revocation: number;
  /** Where focus goes once the confirmation has closed. */
  readonly returnFocus: () => HTMLElement | null;
  readonly focusTarget: (target: HTMLElement | null) => void;
  /** Leaves for Review after this confirmation's own entry is consumed. */
  readonly onReview: (complete: DialogCompletionHandle["complete"]) => void;
}) {
  const t = useTranslations("StorageLayouts");
  const completion = useRef<DialogCompletionHandle>(null);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      completionRef={completion}
      backRevocationEpoch={revocation}
      keepFocusWhilePending
      onCloseAutoFocus={(event) => {
        const target = returnFocus();
        if (!target) return;
        event.preventDefault();
        focusTarget(target);
      }}
      title={t(
        active
          ? "layoutActions.statusConfirmDraftTitle"
          : "layoutActions.statusConfirmActivateTitle",
        { code },
      )}
      description={t(
        active
          ? "layoutActions.statusConfirmDraftDescription"
          : "layoutActions.statusConfirmActivateDescription",
      )}
      cancelLabel={t("cancel")}
      confirmLabel={t(
        active
          ? "layoutActions.statusConfirmDraft"
          : "layoutActions.statusConfirmActivate",
      )}
      pendingLabel={t("statusSaving")}
      pending={pending}
      confirmDisabled={
        !impact?.found ||
        ready !== true ||
        impact.capacityExceeded === true ||
        impact.canArchive === false
      }
      onConfirm={onConfirm}
    >
      {impactLoading ? (
        <p role="status" className="text-sm text-muted">
          {t("layoutActions.impactLoading")}
        </p>
      ) : impact?.found ? (
        <p className="text-sm font-medium" data-testid="status-impact">
          {impact.complete === false ||
          impact.namedRegistrationCountComplete === false ? (
            <span className="mb-1 block font-normal text-muted">
              {t("layoutActions.impactCountsMinimum")}
            </span>
          ) : null}
          {t("layoutActions.impactCounts", {
            zones: impact.zoneCount ?? 0,
            positions: impact.positionCount ?? 0,
            named: impact.namedRegistrationCount ?? 0,
          })}
        </p>
      ) : null}
      {impact?.capacityExceeded ? (
        <Notice
          tone="warning"
          title={storageWriteMessage(t, "LAYOUT_CAPACITY_LIMIT")}
        />
      ) : null}
      {stale ? (
        <Notice tone="warning" title={t("layoutChangedRetry")} />
      ) : !active && ready === undefined ? (
        <p role="status" className="text-sm text-muted">
          {t("layoutActions.readinessChecking")}
        </p>
      ) : !active && ready === false ? (
        <Notice
          tone="warning"
          title={t("layoutActions.statusNotReady")}
          action={
            <Link
              href={storageReviewPath(buildingId)}
              onClick={(event) => {
                if (
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey ||
                  event.button !== 0 ||
                  !completion.current
                )
                  return;
                event.preventDefault();
                onReview(completion.current.complete);
              }}
              className="inline-flex min-h-touch min-w-touch items-center text-sm text-link underline-offset-4 hover:underline"
            >
              {t("review")}
            </Link>
          }
        />
      ) : null}
    </ConfirmDialog>
  );
}
