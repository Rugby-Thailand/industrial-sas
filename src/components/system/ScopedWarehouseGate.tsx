"use client";

import { useTranslations } from "next-intl";
import { useEffect, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { START_HREF } from "@/components/shell/pageRecovery";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { Link } from "@/i18n/navigation";
import { holdWarehouseScope } from "@/lib/workspace/warehouseStore";
import { warehouseLabel } from "@/lib/workspace/workspace";
import { QueryGate } from "./QueryGate";

export interface WarehouseBinding {
  /** The warehouse every read and write of the opened work uses. */
  readonly warehouseId: string;
  /** Set only when a `?warehouseId` link chose it; links keep it. */
  readonly scopedWarehouseId: string | undefined;
}

/**
 * Binds opened task/record work to one warehouse. An authorized
 * `?warehouseId` link is resolved here, locally: it never changes the shared
 * selection, so Back/Forward and refresh reopen the same warehouse. A link to
 * a warehouse the member cannot open (unknown or revoked) shows a recovery
 * notice instead of falling back to the selected one. While linked work is
 * mounted, another tab's choice waits (see `holdWarehouseScope`): adopting it
 * could not rebind this work, and its draft prompt could only discard it.
 *
 * Without a link the shared selection binds, including QueryGate's one-time
 * initial choice, and a cross-tab change keeps the store's existing
 * draft/pending guard.
 */
export function ScopedWarehouseGate({
  requestedWarehouseId,
  loadingLabel,
  children,
}: {
  readonly requestedWarehouseId?: string | undefined;
  readonly loadingLabel?: string;
  readonly children: (binding: WarehouseBinding) => ReactNode;
}): ReactNode {
  const workspace = useWorkspace();
  if (requestedWarehouseId && workspace.readiness.kind === "READY_TO_QUERY") {
    if (!workspace.warehouses.some(({ id }) => id === requestedWarehouseId))
      return <ScopedWarehouseUnavailable />;
    return (
      <HeldScope>
        {children({
          warehouseId: requestedWarehouseId,
          scopedWarehouseId: requestedWarehouseId,
        })}
      </HeldScope>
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

function HeldScope({ children }: { readonly children: ReactNode }) {
  useEffect(() => holdWarehouseScope(), []);
  return <>{children}</>;
}

/**
 * Names the linked warehouse when it differs from the shared selection, so
 * the page states the warehouse its writes go to.
 */
export function ScopedWarehouseNotice({
  scopedWarehouseId,
}: {
  readonly scopedWarehouseId: string | undefined;
}): ReactNode {
  const t = useTranslations("Workspace");
  const { warehouses, selectedWarehouseId } = useWorkspace();
  if (!scopedWarehouseId || scopedWarehouseId === selectedWarehouseId)
    return null;
  const scoped = warehouses.find(({ id }) => id === scopedWarehouseId);
  if (!scoped) return null;
  const selected = warehouses.find(({ id }) => id === selectedWarehouseId);
  return (
    <Notice
      tone="accent"
      testId="scoped-warehouse"
      title={t("scopedTitle", { warehouse: warehouseLabel(scoped) })}
      body={
        selected
          ? t("scopedBody", { selected: warehouseLabel(selected) })
          : t("scopedBodyNoSelection")
      }
    />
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
