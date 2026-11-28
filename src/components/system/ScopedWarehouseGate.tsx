"use client";

import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { START_HREF } from "@/components/shell/pageRecovery";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { Link } from "@/i18n/navigation";
import { failureCodeOf } from "@/lib/convex/ledgerState";
import { readWarehouseScopeRef } from "@/lib/convex/workspaceApi";
import { bindPageWarehouse } from "@/lib/workspace/boundWarehouse";
import { holdWarehouseScope } from "@/lib/workspace/warehouseStore";
import { isWarehouseLinkId } from "@/lib/workspace/warehouseScopeParam";
import {
  warehouseLabel,
  type WarehouseOption,
} from "@/lib/workspace/workspace";
import { LedgerPanelStatus } from "./LedgerPanelStatus";
import { QueryGate } from "./QueryGate";

type NoticeSize = "form" | "wide" | "full";

export interface WarehouseBinding {
  /** The warehouse every read and write of the opened work uses. */
  readonly warehouseId: string;
  /** Set only when a `?warehouseId` link chose it; links keep it. */
  readonly scopedWarehouseId: string | undefined;
}

/**
 * Binds opened task/record work to one warehouse.
 *
 * A `?warehouseId` link (any present value, see `warehouseScopeParam`) is
 * resolved here, locally: it never changes the shared selection, so
 * Back/Forward and refresh reopen the same warehouse. It is authorized from
 * the member's warehouse list when that list is complete, otherwise by the
 * exact server lookup, so a warehouse past the list's bound still opens.
 * Malformed, unknown and revoked links show one recovery notice and never
 * fall back to the selected warehouse. While linked work is mounted the
 * shell shows its warehouse, and another tab's choice waits (see
 * `holdWarehouseScope`).
 *
 * Without a link the shared selection binds, including QueryGate's one-time
 * initial choice, and a cross-tab change keeps the store's draft/pending
 * guard.
 */
export function ScopedWarehouseGate({
  requestedWarehouseId,
  loadingLabel,
  noticeSize = "full",
  unavailableHeader,
  children,
}: {
  readonly requestedWarehouseId?: string | undefined;
  readonly loadingLabel?: string;
  /** The page's own width, so the linked-warehouse notice lines up. */
  readonly noticeSize?: NoticeSize;
  /** Safe header rendered above the refusal notice so direct links keep Back. */
  readonly unavailableHeader?: ReactNode;
  readonly children: (binding: WarehouseBinding) => ReactNode;
}): ReactNode {
  const workspace = useWorkspace();
  if (
    requestedWarehouseId !== undefined &&
    workspace.readiness.kind === "READY_TO_QUERY"
  ) {
    if (!isWarehouseLinkId(requestedWarehouseId))
      return <ScopedWarehouseUnavailable header={unavailableHeader} />;
    const listed = workspace.warehouses.find(
      ({ id }) => id === requestedWarehouseId,
    );
    return (
      <ResolvedLinkedScope
        warehouseId={requestedWarehouseId}
        listed={listed}
        complete={workspace.complete}
        noticeSize={noticeSize}
        unavailableHeader={unavailableHeader}
        {...(loadingLabel === undefined ? {} : { loadingLabel })}
      >
        {children}
      </ResolvedLinkedScope>
    );
  }
  return (
    <QueryGate
      scope="WAREHOUSE"
      {...(loadingLabel === undefined ? {} : { loadingLabel })}
    >
      {(warehouseId) => children({ warehouseId, scopedWarehouseId: undefined })}
    </QueryGate>
  );
}

/**
 * Resolves one syntactically valid `?warehouseId` link in a single stable
 * component tree so moving across the 100-item workspace list boundary in
 * either direction never unmounts an open draft. Only a real refusal unmounts.
 */
function ResolvedLinkedScope({
  warehouseId,
  listed,
  complete,
  noticeSize,
  loadingLabel,
  unavailableHeader,
  children,
}: {
  readonly warehouseId: string;
  readonly listed: WarehouseOption | undefined;
  readonly complete: boolean;
  readonly noticeSize: NoticeSize;
  readonly loadingLabel?: string;
  readonly unavailableHeader?: ReactNode;
  readonly children: (binding: WarehouseBinding) => ReactNode;
}) {
  const needsLookup = !listed && !complete;
  // Retry drops the failed subscription for one commit, then asks again.
  const [retrying, setRetrying] = useState(false);
  // Skipped while listed, so an earlier lookup's answer never outlives it.
  // A failed lookup answers with an Error instead of throwing: a transient
  // failure must not take the linked work, and its draft, down with it.
  const answer = useQueries(
    needsLookup && !retrying
      ? { lookup: { query: readWarehouseScopeRef, args: { warehouseId } } }
      : {},
  ).lookup as
    FunctionReturnType<typeof readWarehouseScopeRef> | Error | undefined;
  const failed = answer instanceof Error;
  const outcome = failed ? undefined : answer;
  // A retry from the loading state: its focus wrapper leaves when the
  // warehouse resolves, so focus then moves into the resolved page.
  const focusOnResolve = useRef(false);
  const retry = () => {
    if (warehouse === null) focusOnResolve.current = true;
    setRetrying(true);
    setTimeout(() => setRetrying(false), 0);
  };
  const resolved =
    listed ?? (outcome?.ok ? (outcome.value.warehouse ?? null) : null);
  // The last authorized warehouse for this ID covers a pending lookup.
  const [retained, setRetained] = useState<WarehouseOption | null>(null);
  if (
    resolved !== null &&
    (retained === null ||
      retained.id !== resolved.id ||
      retained.code !== resolved.code ||
      retained.name !== resolved.name)
  )
    setRetained(resolved);
  const refused =
    !listed &&
    (complete ||
      (outcome !== undefined && (!outcome.ok || !outcome.value.warehouse)));
  if (refused && retained !== null) setRetained(null);
  const warehouse = refused
    ? null
    : (resolved ?? (retained?.id === warehouseId ? retained : null));
  const shown = warehouse?.id;
  useEffect(() => {
    if (refused) focusOnResolve.current = false;
    if (shown === undefined || !focusOnResolve.current) return;
    focusOnResolve.current = false;
    return focusResolvedPage();
  }, [refused, shown]);
  return refused ? (
    <ScopedWarehouseUnavailable header={unavailableHeader} />
  ) : warehouse === null ? (
    <RetryFocus>
      <LedgerPanelStatus
        state={
          failed
            ? { kind: "ERROR", code: failureCodeOf(answer) }
            : { kind: "LOADING" }
        }
        {...(failed ? { action: <RetryButton onRetry={retry} /> } : {})}
        {...(loadingLabel === undefined ? {} : { label: loadingLabel })}
      />
    </RetryFocus>
  ) : (
    <LinkedScope
      warehouse={warehouse}
      noticeSize={noticeSize}
      {...(failed ? { onRetry: retry } : {})}
    >
      {children}
    </LinkedScope>
  );
}

/**
 * After a retry resolves, as elsewhere when a control leaves: the page's main
 * heading, else the first focusable control of the main content. A page whose
 * own query still loads renders these later, so the handoff waits for them
 * until the page unmounts, the user acts, or a few seconds pass. It never
 * takes focus that something else has placed.
 */
function focusResolvedPage(): () => void {
  const place = () => {
    const focused = document.activeElement;
    if (focused && focused !== document.body && focused.isConnected)
      return true;
    const main = document.querySelector<HTMLElement>("main") ?? document.body;
    const heading = main.querySelector<HTMLElement>("h1");
    const target =
      heading ??
      main.querySelector<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
    if (!target) return false;
    if (target === heading && !target.hasAttribute("tabindex"))
      target.tabIndex = -1;
    target.focus({ preventScroll: true });
    return true;
  };
  if (place()) return () => {};
  const observer = new MutationObserver(() => {
    if (place()) stop();
  });
  const timer = setTimeout(() => stop(), 5000);
  function stop() {
    observer.disconnect();
    clearTimeout(timer);
    window.removeEventListener("pointerdown", stop, true);
    window.removeEventListener("keydown", stop, true);
  }
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["disabled", "tabindex", "href"],
  });
  window.addEventListener("pointerdown", stop, true);
  window.addEventListener("keydown", stop, true);
  return stop;
}

/**
 * Stays mounted while a retry resubscribes, so focus has a stable place to
 * go when the Try again button leaves with the failure it answered.
 */
function RetryFocus({ children }: { readonly children: ReactNode }) {
  return (
    <div data-retry-focus tabIndex={-1} className="outline-none">
      {children}
    </div>
  );
}

function RetryButton({ onRetry }: { readonly onRetry: () => void }) {
  const panel = useTranslations("Panel");
  return (
    <Button
      type="button"
      variant="outline"
      onClick={(event) => {
        event.currentTarget
          .closest<HTMLElement>("[data-retry-focus]")
          ?.focus({ preventScroll: true });
        onRetry();
      }}
    >
      {panel("retry")}
    </Button>
  );
}

/** A recheck of an authorized warehouse failed; nothing was refused. */
function RecheckFailed({ onRetry }: { readonly onRetry: () => void }) {
  const t = useTranslations("Workspace");
  return (
    <Notice
      tone="warning"
      role="alert"
      layout="row"
      testId="scoped-warehouse-check-failed"
      title={t("scopedCheckFailed")}
      body={t("scopedCheckFailedHint")}
      action={<RetryButton onRetry={onRetry} />}
    />
  );
}

function LinkedScope({
  warehouse,
  noticeSize,
  onRetry,
  children,
}: {
  readonly warehouse: WarehouseOption;
  readonly noticeSize: NoticeSize;
  /** Set while a recheck of this already-authorized warehouse failed. */
  readonly onRetry?: () => void;
  readonly children: (binding: WarehouseBinding) => ReactNode;
}) {
  const { id, code, name } = warehouse;
  useEffect(() => holdWarehouseScope(), []);
  useEffect(() => bindPageWarehouse({ id, code, name }), [id, code, name]);
  return (
    <>
      <ScopedWarehouseNotice warehouse={warehouse} size={noticeSize} />
      <RetryFocus>
        {onRetry ? (
          <PageContainer size={noticeSize}>
            <RecheckFailed onRetry={onRetry} />
          </PageContainer>
        ) : null}
      </RetryFocus>
      {children({ warehouseId: id, scopedWarehouseId: id })}
    </>
  );
}

/**
 * Names the linked warehouse when it differs from the shared selection, so
 * the page states the warehouse its writes go to.
 */
function ScopedWarehouseNotice({
  warehouse,
  size,
}: {
  readonly warehouse: WarehouseOption;
  readonly size: NoticeSize;
}): ReactNode {
  const t = useTranslations("Workspace");
  const { warehouses, selectedWarehouseId } = useWorkspace();
  if (warehouse.id === selectedWarehouseId) return null;
  const selected = warehouses.find(({ id }) => id === selectedWarehouseId);
  return (
    <PageContainer size={size}>
      <Notice
        tone="accent"
        testId="scoped-warehouse"
        title={t("scopedTitle", { warehouse: warehouseLabel(warehouse) })}
        body={
          selected
            ? t("scopedBody", { selected: warehouseLabel(selected) })
            : t("scopedBodyNoSelection")
        }
      />
    </PageContainer>
  );
}

function ScopedWarehouseUnavailable({
  header,
}: {
  readonly header?: ReactNode;
}) {
  const t = useTranslations("Workspace");
  const panel = useTranslations("Panel");
  const notice = (
    <Notice
      tone="warning"
      testId="scoped-warehouse-unavailable"
      title={t("scopedUnavailable")}
      body={t("scopedUnavailableHint")}
      action={
        <Button asChild variant="outline">
          <Link href={START_HREF}>{panel("goToStart")}</Link>
        </Button>
      }
    />
  );
  if (!header) return notice;
  return (
    <>
      {header}
      {notice}
    </>
  );
}
