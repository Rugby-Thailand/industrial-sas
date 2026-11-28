"use client";

import { useQuery } from "convex/react";
import { useTranslations } from "next-intl";
import { useEffect, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { START_HREF } from "@/components/shell/pageRecovery";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { Link } from "@/i18n/navigation";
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
  children,
}: {
  readonly requestedWarehouseId?: string | undefined;
  readonly loadingLabel?: string;
  /** The page's own width, so the linked-warehouse notice lines up. */
  readonly noticeSize?: NoticeSize;
  readonly children: (binding: WarehouseBinding) => ReactNode;
}): ReactNode {
  const workspace = useWorkspace();
  if (
    requestedWarehouseId !== undefined &&
    workspace.readiness.kind === "READY_TO_QUERY"
  ) {
    if (!isWarehouseLinkId(requestedWarehouseId))
      return <ScopedWarehouseUnavailable />;
    const listed = workspace.warehouses.find(
      ({ id }) => id === requestedWarehouseId,
    );
    if (listed)
      return (
        <LinkedScope warehouse={listed} noticeSize={noticeSize}>
          {children}
        </LinkedScope>
      );
    if (workspace.complete) return <ScopedWarehouseUnavailable />;
    return (
      <LookedUpScope
        warehouseId={requestedWarehouseId}
        noticeSize={noticeSize}
        {...(loadingLabel === undefined ? {} : { loadingLabel })}
      >
        {children}
      </LookedUpScope>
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

/** A link past the bounded list: the server checks this one warehouse. */
function LookedUpScope({
  warehouseId,
  noticeSize,
  loadingLabel,
  children,
}: {
  readonly warehouseId: string;
  readonly noticeSize: NoticeSize;
  readonly loadingLabel?: string;
  readonly children: (binding: WarehouseBinding) => ReactNode;
}) {
  const outcome = useQuery(readWarehouseScopeRef, { warehouseId });
  if (outcome === undefined)
    return (
      <LedgerPanelStatus
        state={{ kind: "LOADING" }}
        {...(loadingLabel === undefined ? {} : { label: loadingLabel })}
      />
    );
  if (!outcome.ok || !outcome.value.warehouse)
    return <ScopedWarehouseUnavailable />;
  return (
    <LinkedScope warehouse={outcome.value.warehouse} noticeSize={noticeSize}>
      {children}
    </LinkedScope>
  );
}

function LinkedScope({
  warehouse,
  noticeSize,
  children,
}: {
  readonly warehouse: WarehouseOption;
  readonly noticeSize: NoticeSize;
  readonly children: (binding: WarehouseBinding) => ReactNode;
}) {
  const { id, code, name } = warehouse;
  useEffect(() => holdWarehouseScope(), []);
  useEffect(() => bindPageWarehouse({ id, code, name }), [id, code, name]);
  return (
    <>
      <ScopedWarehouseNotice warehouse={warehouse} size={noticeSize} />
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

function ScopedWarehouseUnavailable() {
  const t = useTranslations("Workspace");
  const panel = useTranslations("Panel");
  return (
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
}
