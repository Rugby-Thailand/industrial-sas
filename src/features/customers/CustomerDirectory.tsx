"use client";

import { useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useState, type RefObject } from "react";
import { api } from "../../../convex/_generated/api";
import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { UpdatingRegion } from "@/components/system/UpdatingRegion";
import { Button } from "@/components/ui/button";
import { SelectControl } from "@/components/ui/SelectControl";
import { Notice } from "@/components/ui/Notice";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { SearchField } from "@/components/ui/SearchField";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { useKeptResult } from "@/hooks/useKeptResult";
import {
  useDebouncedSearch,
  useScanContinuation,
} from "@/hooks/useScanContinuation";
import { customerWorkspacePath } from "@/lib/navigation";
import {
  readRememberedCustomerStatus,
  type CustomerStatusFilter,
} from "./useCustomerCatalogueState";

export function CustomerDirectory({
  scope,
  currentId,
  warehouse,
  searchRef,
  navigating,
}: {
  readonly scope: string;
  readonly currentId: string;
  readonly warehouse: string;
  readonly searchRef: RefObject<HTMLInputElement | null>;
  readonly navigating: boolean;
}) {
  const t = useTranslations("Customers");
  const desktop = useMediaQuery("(min-width: 64rem)");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(() =>
    readRememberedCustomerStatus(scope),
  );
  const settled = useDebouncedSearch(search);
  const criteria = { search: settled, status };
  const criteriaKey = JSON.stringify(criteria);
  const [position, setPosition] = useState<{ key: string; cursors: string[] }>({
    key: criteriaKey,
    cursors: [],
  });
  const cursors = position.key === criteriaKey ? position.cursors : [];
  if (position.key !== criteriaKey)
    setPosition({ key: criteriaKey, cursors: [] });
  const paging = {
    cursor: cursors.at(-1),
    canPrevious: cursors.length > 0,
    previous: () =>
      setPosition({ key: criteriaKey, cursors: cursors.slice(0, -1) }),
    next: (cursor: string) =>
      setPosition({ key: criteriaKey, cursors: [...cursors, cursor] }),
    reset: () => setPosition({ key: criteriaKey, cursors: [] }),
  };
  const scan = useScanContinuation(JSON.stringify([criteria, paging.cursor]));
  const outcome = useQuery(
    api.customers.catalogue.listCustomersPage,
    desktop && search === settled
      ? {
          search: settled,
          ...(status === "ALL" ? {} : { status }),
          ...(paging.cursor ? { cursor: paging.cursor } : {}),
          ...(scan.cursor ? { scanCursor: scan.cursor } : {}),
          pageSize: 20,
        }
      : "skip",
  );
  const sync = useCatalogueSync({
    outcome,
    continuation: scan,
    paging,
    resetKey: criteriaKey,
  });
  const live =
    outcome?.ok && outcome.value.status === "ready" ? outcome.value : undefined;
  // While a search, status or page loads, the last page stays dimmed.
  const kept = useKeptResult(
    live,
    !desktop || outcome?.ok === false ? null : scope,
    JSON.stringify([search, status, paging.cursor ?? null]),
  );
  const entries = kept.data?.page ?? [];
  const canNext = live && !live.isDone && live.continueCursor;
  return (
    <aside
      aria-label={t("title")}
      inert={navigating}
      className="hidden min-w-0 flex-col rounded-lg border border-border bg-surface lg:sticky lg:top-4 lg:flex"
    >
      <h2 className="border-b border-border px-4 py-3 font-semibold">
        {t("title")}
      </h2>
      <div className="space-y-2 border-b border-border p-3">
        <SearchField
          inputRef={searchRef}
          label={t("workspace.directorySearch")}
          placeholder={t("workspace.searchPlaceholder")}
          clearLabel={t("clearSearch")}
          value={search}
          onValueChange={setSearch}
        />
        <SelectControl
          label={t("statusFilter")}
          placeholder={t("statusFilter")}
          emptyLabel={t("statusActive")}
          value={status}
          onValueChange={(value) => setStatus(value as CustomerStatusFilter)}
          className="w-full"
          options={[
            { value: "ACTIVE", label: t("statusActive") },
            { value: "ALL", label: t("statusAll") },
            { value: "ARCHIVED", label: t("statusArchived") },
          ]}
        />
      </div>
      {outcome && !outcome.ok ? (
        <div className="p-3">
          <LedgerPanelStatus
            state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
          />
        </div>
      ) : outcome?.value.status === "reset" ? (
        <div className="p-3">
          <Notice
            tone="warning"
            title={t("loadError")}
            action={
              <Button variant="link" onClick={sync.retry}>
                {t("workspace.retry")}
              </Button>
            }
          />
        </div>
      ) : kept.data === undefined ||
        // A kept empty answer is no help: show the loading state instead.
        (kept.stale && entries.length === 0) ? (
        <div className="p-3">
          <LedgerPanelStatus state={{ kind: "LOADING" }} />
        </div>
      ) : entries.length === 0 ? (
        <p className="p-4 text-sm text-muted">{t("workspace.noCustomers")}</p>
      ) : (
        <UpdatingRegion updating={kept.stale} testId="customer-directory-rows">
          <RowList plain className="mx-0 max-h-[55dvh] overflow-y-auto">
            {entries.map((entry) => (
              <ListRow
                key={entry.customerId}
                href={customerWorkspacePath(entry.customerId, { warehouse })}
                prefetch={false}
                selected={entry.customerId === currentId}
                title={entry.name}
                facts={[entry.code, entry.province].filter(Boolean).join(" · ")}
                status={
                  entry.status === "ARCHIVED" ? (
                    <StatusBadge tone="muted" label={t("statusArchived")} />
                  ) : undefined
                }
              />
            ))}
          </RowList>
        </UpdatingRegion>
      )}
      <div className="border-t border-border p-2 empty:hidden">
        <CursorPagination
          page={cursors.length + 1}
          canPrevious={paging.canPrevious}
          canNext={Boolean(canNext)}
          onPrevious={paging.previous}
          onNext={() => {
            if (canNext) paging.next(canNext);
          }}
          loading={live === undefined}
          label={t("title")}
          separated={false}
          hideOnSinglePage
        />
      </div>
    </aside>
  );
}
