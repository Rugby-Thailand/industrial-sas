"use client";

import { useQuery } from "convex/react";
import { useFormatter, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import type { RefValue } from "@/lib/convex/clientRef";
import {
  finishedGoodsAtLocationPath,
  jobScanRecordsPath,
} from "@/lib/navigation";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { useScanRecovery } from "@/hooks/useScanRecovery";

const PREVIEW_SIZE = 3;
type Ticket = RefValue<typeof fgRefs.listJobScans>["items"][number];

export function LocationScannedTickets({
  warehouseId,
  locationId,
  code,
}: {
  readonly warehouseId: string;
  readonly locationId: string;
  readonly code: string;
}) {
  const t = useTranslations("JobScan");
  const layout = useTranslations("StorageLayouts");
  const format = useFormatter();
  const scope = JSON.stringify([warehouseId, locationId]);
  const recovery = useScanRecovery(scope);
  const outcome = useQuery(fgRefs.listJobScans, {
    warehouseId,
    filter: "MAPPED",
    locationId,
    pageSize: PREVIEW_SIZE,
    progressive: true,
    ...(recovery.cursor ? { scanCursor: recovery.cursor } : {}),
  });
  const tracked = recovery.track(outcome);
  useCatalogueSync({
    outcome: tracked.outcome,
    continuation: tracked.continuation,
    resetKey: recovery.key,
  });
  const result = outcome?.ok ? outcome.value : undefined;
  const records: readonly Ticket[] =
    result?.status === "ready" ? result.items : [];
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
      {!empty && (
        <Link
          href={jobScanRecordsPath({ warehouseId, search: code, locationId })}
          prefetch={false}
          className="inline-flex min-h-touch items-center text-xs font-medium text-link underline-offset-4 hover:underline"
        >
          {t("viewSpotTickets")}
        </Link>
      )}
      <Link
        href={finishedGoodsAtLocationPath(warehouseId, { locationId, code })}
        prefetch={false}
        className="inline-flex min-h-touch items-center text-xs font-medium text-link underline-offset-4 hover:underline"
      >
        {layout("viewStoredGoods")}
      </Link>
    </section>
  );
}
