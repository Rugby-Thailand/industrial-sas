"use client";

import { useQuery } from "@/lib/convex/react";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import type { RefValue } from "@/lib/convex/clientRef";
import {
  finishedGoodsAtLocationPath,
  jobScanRecordsPath,
} from "@/lib/navigation";
import { useCan } from "@/hooks/useCan";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { useScanRecovery } from "@/hooks/useScanRecovery";

const PREVIEW_SIZE = 3;
type Ticket = RefValue<typeof fgRefs.listJobScans>["items"][number];

export function LocationScannedTickets({
  warehouseId,
  locationId,
  code,
  supportPositionId,
}: {
  readonly warehouseId: string;
  readonly locationId: string;
  readonly code: string;
  readonly supportPositionId?: string | undefined;
}) {
  const t = useTranslations("JobScan");
  const layout = useTranslations("StorageLayouts");
  const canReadScans = useCan("scanRecords", "read");
  const format = useFormatter();
  const scope = JSON.stringify([warehouseId, locationId]);
  const recovery = useScanRecovery(scope);
  const outcome = useQuery(
    fgRefs.listJobScans,
    canReadScans
      ? {
          warehouseId,
          filter: "MAPPED",
          locationId,
          pageSize: PREVIEW_SIZE,
          progressive: true,
          ...(recovery.attempt ? { attempt: recovery.attempt } : {}),
          ...(recovery.cursor ? { scanCursor: recovery.cursor } : {}),
        }
      : "skip",
  );
  const tracked = recovery.track(outcome);
  useCatalogueSync({
    outcome: tracked.outcome,
    continuation: tracked.continuation,
    resetKey: recovery.key,
  });
  const result = outcome?.ok ? outcome.value : undefined;
  const records: readonly Ticket[] =
    result?.status === "ready" || result?.status === "scanning"
      ? result.items
      : [];
  const failed =
    outcome?.ok === false || result?.status === "reset" || tracked.stalled;
  const empty = result?.status === "ready" && records.length === 0;
  let status = t("spotTicketsLoading");
  if (failed) status = t("spotTicketsFailed");
  else if (tracked.paused && result?.status === "scanning")
    status = t("recordList.paused", { count: result.scanned });
  else if (empty) status = t("spotTicketsEmpty");
  else if (result?.status === "ready")
    status = t(result.isDone ? "spotTicketCount" : "spotTicketMore", {
      count: records.length,
    });
  return (
    <>
      {canReadScans && (
        <section
          aria-label={t("scannedFinishedGoods")}
          className="mt-3 space-y-2 border-t border-border pt-3"
        >
          <p className="text-sm font-semibold">{t("scannedFinishedGoods")}</p>
          <p role="status" className="text-xs text-muted">
            {status}
          </p>
          {records.length > 0 && (
            <ul className="divide-y divide-border text-xs">
              {records.map((record) => (
                <li key={record.id} className="space-y-1 py-2 wrap-anywhere">
                  <p className="font-medium">
                    {record.partName || record.productBarcodeText}
                  </p>
                  <p className="text-muted">
                    {record.factoryOrder}
                    {record.quantity !== undefined &&
                      ` · ${t("spotTicketQuantity", {
                        quantity: format.number(record.quantity),
                      })}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {failed && (
            <Button variant="outline" size="sm" onClick={recovery.retry}>
              {t("recordList.retry")}
            </Button>
          )}
          {tracked.paused && (
            <Button variant="outline" size="sm" onClick={recovery.resume}>
              {t("recordList.continue")}
            </Button>
          )}
          {!empty && (
            <Link
              href={jobScanRecordsPath({
                warehouseId,
                search: code,
                locationId,
              })}
              prefetch={false}
              className="inline-flex min-h-touch items-center text-xs font-medium text-link underline-offset-4 hover:underline"
            >
              {t("viewSpotTickets")}
            </Link>
          )}
        </section>
      )}
      <Link
        href={finishedGoodsAtLocationPath(warehouseId, {
          locationId,
          code,
          ...(supportPositionId ? { supportPositionId } : {}),
        })}
        prefetch={false}
        className="inline-flex min-h-touch items-center text-xs font-medium text-link underline-offset-4 hover:underline"
      >
        {layout("viewStoredGoods")}
      </Link>
    </>
  );
}

export function PositionScanRecordsLink({
  warehouseId,
  position,
}: {
  readonly warehouseId: string;
  readonly position: { readonly locationId: string; readonly code: string };
}) {
  const t = useTranslations("StorageLayouts");
  if (!useCan("scanRecords", "read")) return null;
  return (
    <Link
      className="inline-flex min-h-touch items-center text-xs text-link hover:underline"
      href={jobScanRecordsPath({
        warehouseId,
        locationId: position.locationId,
        search: position.code,
      })}
      prefetch={false}
    >
      {t("viewScansForLocation", { code: position.code })}
    </Link>
  );
}
