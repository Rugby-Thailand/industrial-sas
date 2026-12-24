"use client";

import { useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { api } from "../../../convex/_generated/api";
import { clientRef } from "@/lib/convex/clientRef";
import { useCursorPagination } from "@/hooks/useCursorPagination";
import { useScanContinuation } from "@/hooks/useScanContinuation";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { CursorPagination } from "@/components/system/CursorPagination";
import { DataGate } from "@/components/system/DataGate";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Link } from "@/i18n/navigation";
import { mapSpotPath } from "@/lib/storageMapPaths";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { ListRow, RowList } from "@/components/ui/ListRow";

const reference = clientRef(api.finishedGoods.jobScanLocations.page);
export function NamedLocationCatalogue({
  warehouseId,
  search,
  status,
  building,
  floor,
}: {
  warehouseId: string;
  search: string;
  status: string;
  building: string;
  floor: string;
}) {
  const t = useTranslations("JobScan");
  const criteria = {
    warehouseId,
    search,
    ...(status !== "ALL" ? { status } : {}),
    ...(building !== "ALL" ? { buildingId: building } : {}),
    ...(floor !== "ALL" ? { floorNumber: Number(floor) } : {}),
  };
  const paging = useCursorPagination({
    scope: `named-locations:${warehouseId}`,
    criteria,
  });
  const scan = useScanContinuation(
    JSON.stringify([criteria, paging.cursor, paging.pageSize]),
  );
  const outcome = useQuery(reference, {
    ...criteria,
    pageSize: paging.pageSize,
    ...(paging.cursor ? { cursor: paging.cursor } : {}),
    ...(scan.cursor ? { scanCursor: scan.cursor } : {}),
  });
  useCatalogueSync({
    outcome,
    continuation: scan,
    paging,
    resetKey: JSON.stringify(criteria),
  });
  return (
    <section className="space-y-3" aria-label={t("registeredLocations")}>
      <SectionHeader
        title={t("registeredLocations")}
        helpText={t("registeredLocationsHint")}
      />
      <DataGate outcome={outcome}>
        {(result) =>
          result.status === "ready" ? (
            <>
              {result.page.length ? (
                <RowList>
                  {result.page.map((row) =>
                    row.location ? (
                      <ListRow
                        key={row._id}
                        title={
                          <>
                            <span className="font-mono">
                              {row.location.code}
                            </span>
                            {row.location.name === row.location.code
                              ? ""
                              : ` · ${row.location.name}`}
                          </>
                        }
                        facts={
                          <>
                            <Link
                              className="text-link hover:underline"
                              href={mapSpotPath(
                                row.location.buildingId,
                                row.location.locationId,
                              )}
                            >
                              {row.location.buildingName}
                            </Link>
                            {row.location.floorNumber === undefined
                              ? ""
                              : ` · ${t("floorNumber", { number: row.location.floorNumber })}`}
                            {` · ${t("dimensionsNotRecorded")}`}
                          </>
                        }
                        status={
                          <StatusBadge
                            tone="warning"
                            label={t("layoutPending")}
                          />
                        }
                      />
                    ) : null,
                  )}
                </RowList>
              ) : (
                <p className="text-sm text-muted">
                  {t("noRegisteredLocations")}
                </p>
              )}
              <CursorPagination
                label={t("registeredLocationPagination")}
                page={paging.page}
                pageSize={paging.pageSize}
                onPageSizeChange={paging.setPageSize}
                onPrevious={paging.previous}
                onNext={() => paging.next(result.continueCursor)}
                canPrevious={paging.canPrevious}
                canNext={!result.isDone}
              />
            </>
          ) : (
            <p role="status" className="text-sm text-muted">
              {t("checkingLocation")}
            </p>
          )
        }
      </DataGate>
    </section>
  );
}
