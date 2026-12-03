"use client";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { ROUTES, storageBuildingPath } from "@/lib/navigation";
import { warehouseLabel } from "@/lib/workspace/workspace";
import { useTranslations } from "next-intl";

export function LoadingCard({ label }: { readonly label?: string }) {
  return (
    <LedgerPanelStatus
      state={{ kind: "LOADING" }}
      {...(label === undefined ? {} : { label })}
    />
  );
}

export function QueryFailure() {
  const t = useTranslations("StorageLayouts");
  return <Notice tone="warning" title={t("loadError")} />;
}

/**
 * A building or review link whose building cannot be shown keeps its page
 * frame: a heading, the breadcrumb trail and header Back to the declared
 * parent (SS-02). A building in another warehouse reads as not found here, so
 * the hint names the selected one. A refused read is an authorization denial
 * on a live subscription, which updates by itself when access changes; it
 * shows its technical reference rather than a Retry that would repeat it.
 */
export function BuildingUnavailable({
  warehouseId,
  buildingId,
  page,
  deniedRequestId,
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
  readonly page: "building" | "review";
  readonly deniedRequestId?: string | undefined;
}) {
  const t = useTranslations("StorageLayouts");
  const { warehouses } = useWorkspace();
  const warehouse = warehouses?.find((option) => option.id === warehouseId);
  const denied = deniedRequestId !== undefined;
  return (
    <div className="space-y-4">
      <PageHeader
        title={t(denied ? "loadErrorTitle" : "notFoundTitle")}
        breadcrumbs={
          page === "review"
            ? [
                { label: t("breadcrumbRoot"), href: ROUTES.storageLayouts },
                {
                  label: t("buildingCrumb"),
                  href: storageBuildingPath(buildingId),
                },
              ]
            : [{ label: t("breadcrumbRoot"), href: ROUTES.storageLayouts }]
        }
        backFallbackHref={
          page === "review"
            ? storageBuildingPath(buildingId)
            : ROUTES.storageLayouts
        }
      />
      {denied ? (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: deniedRequestId }}
        />
      ) : (
        <Notice
          tone="warning"
          title={t("notFound")}
          body={
            warehouse === undefined
              ? t("notFoundHintGeneric")
              : t("notFoundHint", { warehouse: warehouseLabel(warehouse) })
          }
          testId="building-not-found"
        />
      )}
    </div>
  );
}
