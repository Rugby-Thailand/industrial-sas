"use client";

import { LayoutGrid, Search, Table2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/SelectControl";
import {
  decodeLocationCatalogueState,
  type LocationCatalogueState,
} from "./useLocationCatalogueState";

/** Static orientation while QueryGate waits. No query, permission or URL writes. */
export function StorageCataloguePending() {
  const params = useSearchParams();
  return (
    <StorageCataloguePendingFrame
      intent={decodeLocationCatalogueState(params.get("locations"))}
    />
  );
}

/** Query-free controls; the caller supplies the actual resolved intent. */
export function StorageCataloguePendingFrame({
  intent,
}: {
  readonly intent: LocationCatalogueState;
}) {
  const th = useLocale() === "th";
  const t = useTranslations("StorageLayouts");
  const table = intent.view === "table";
  const search = table
    ? th
      ? "ค้นหาจุดจัดเก็บ"
      : "Search locations"
    : t("search");
  return (
    <div className="space-y-4" data-testid="storage-catalogue-pending">
      <div
        role="group"
        aria-label={th ? "มุมมองรายการ" : "Catalogue view"}
        className="inline-flex max-w-full gap-1 rounded-lg border border-border bg-surface p-1 max-sm:w-full"
      >
        {(["cards", "table"] as const).map((view) => {
          const Icon = view === "cards" ? LayoutGrid : Table2;
          return (
            <Button
              key={view}
              type="button"
              disabled
              variant={intent.view === view ? "active" : "ghost"}
              size="sm"
              className="min-h-12 gap-2 px-3 max-sm:flex-1"
              aria-pressed={intent.view === view}
            >
              <Icon aria-hidden="true" className="size-4" />
              {view === "cards"
                ? th
                  ? "อาคาร"
                  : "Buildings"
                : th
                  ? "จุดจัดเก็บทั้งหมด"
                  : "All locations"}
            </Button>
          );
        })}
      </div>
      <div
        className={
          table
            ? "grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_1fr_1fr_8rem]"
            : "grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]"
        }
      >
        <label className="relative min-w-0">
          <span className="sr-only">{search}</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
          />
          <Input
            disabled
            readOnly
            value={intent.search}
            placeholder={search}
            className="pl-10"
          />
        </label>
        <SelectControl
          disabled
          value={intent.status}
          onValueChange={() => undefined}
          label={t("statusFilter")}
          placeholder={t("statusFilter")}
          emptyLabel={t("allStatuses")}
          options={[
            { value: "ALL", label: t("allStatuses") },
            { value: "DRAFT", label: t("draft") },
            { value: "ACTIVE", label: t("active") },
            { value: "ARCHIVED", label: t("archived") },
          ]}
        />
        {table && (
          <>
            <Input
              disabled
              readOnly
              aria-label={th ? "อาคาร" : "Building"}
              placeholder={th ? "อาคาร" : "Building"}
              value={
                intent.building === "ALL"
                  ? th
                    ? "ทุกอาคาร"
                    : "All buildings"
                  : ""
              }
            />
            <Input
              disabled
              readOnly
              aria-label={th ? "ชั้น" : "Floor"}
              value={
                intent.floor === "ALL"
                  ? th
                    ? "ทุกชั้น"
                    : "All floors"
                  : `${th ? "ชั้น" : "Floor"} ${intent.floor}`
              }
            />
          </>
        )}
      </div>
    </div>
  );
}
