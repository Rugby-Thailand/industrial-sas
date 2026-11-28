"use client";

import { useQuery } from "convex/react";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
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

type ScopeOutcome = ReturnType<typeof useQuery<typeof readWarehouseScopeRef>>;

function sameScopeOutcome(a: ScopeOutcome, b: ScopeOutcome): boolean {
  if (a === b) return true;
  if (!a || !b || a.ok !== b.ok) return false;
  if (!a.ok || !b.ok) return true;
  const left = a.value.warehouse;
  const right = b.value.warehouse;
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.id === right.id &&
    left.code === right.code &&
    left.name === right.name
  );
}

function WarehouseScopeLookup({
  warehouseId,
  onOutcome,
}: {
  readonly warehouseId: string;
  readonly onOutcome: (warehouseId: string, outcome: ScopeOutcome) => void;
}) {
  const outcome = useQuery(readWarehouseScopeRef, { warehouseId });
  const ok = outcome?.ok;
  const warehouse = outcome?.ok ? outcome.value.warehouse : undefined;
  const hasOutcome = outcome !== undefined;
  const id = warehouse?.id;
  const code = warehouse?.code;
  const name = warehouse?.name;
  useLayoutEffect(() => {
    if (!hasOutcome) return;
    onOutcome(warehouseId, outcome);
    // Depend on resolved value fields so fresh-object query mocks never loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasOutcome, ok, id, code, name, onOutcome, warehouseId]);
  return null;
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
  const [lookup, setLookup] = useState<{
    readonly warehouseId: string;
    readonly outcome: ReturnType<typeof useQuery<typeof readWarehouseScopeRef>>;
  } | null>(null);
  const [retained, setRetained] = useState<WarehouseOption | null>(null);
  const currentOutcome =
    needsLookup && lookup?.warehouseId === warehouseId
      ? lookup.outcome
      : undefined;
  const resolved = listed
    ? listed
    : currentOutcome?.ok && currentOutcome.value.warehouse
      ? currentOutcome.value.warehouse
      : null;
  if (
    resolved !== null &&
    (retained === null ||
      retained.id !== resolved.id ||
      retained.code !== resolved.code ||
      retained.name !== resolved.name)
  ) {
    setRetained(resolved);
  }
  const refused =
    !listed &&
    (complete ||
      (currentOutcome !== undefined &&
        (!currentOutcome.ok || !currentOutcome.value.warehouse)));
  if (refused && retained !== null) setRetained(null);
  const warehouse = refused
    ? null
    : (resolved ?? (retained?.id === warehouseId ? retained : null));
  const recordLookup = useCallback(
    (id: string, outcome: ScopeOutcome) =>
      setLookup((prev) =>
        prev?.warehouseId === id && sameScopeOutcome(prev.outcome, outcome)
          ? prev
          : { warehouseId: id, outcome },
      ),
    [],
  );
  return (
    <>
      {needsLookup ? (
        <WarehouseScopeLookup
          warehouseId={warehouseId}
          onOutcome={recordLookup}
        />
      ) : null}
      {refused ? (
        <ScopedWarehouseUnavailable header={unavailableHeader} />
      ) : warehouse === null ? (
        <LedgerPanelStatus
          state={{ kind: "LOADING" }}
          {...(loadingLabel === undefined ? {} : { label: loadingLabel })}
        />
      ) : (
        <LinkedScope warehouse={warehouse} noticeSize={noticeSize}>
          {children}
        </LinkedScope>
      )}
    </>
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
