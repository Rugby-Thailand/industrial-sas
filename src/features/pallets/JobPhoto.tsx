"use client";

import { Camera, ImagePlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import {
  JobScanPhotoPreview,
  StillPhotoCamera,
  useSheetPhoto,
} from "@/features/finishedGoods";
import { useProducts, valueOf } from "@/features/storageKit";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { useRouter } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import { oldSheetRefs, packJobRefs } from "@/lib/convex/stockApi";
import { guardedNavigate } from "@/lib/navigationGuard";
import { oldSheetsPath } from "@/lib/storageMapPaths";
import type { FilledJob } from "./jobDraft";
import { SheetForm } from "./SheetForm";
import { sheetRead, type SheetRead } from "./sheetRead";

/** The photo needs the right to read sheets, the job the right to pack. */
export function useMayPhotograph() {
  const mayPack = useCan("stock", "handleGoods");
  const mayScan = useCan("scanRecords", "create");
  return mayPack && mayScan;
}

export interface JobPhotoProps {
  readonly warehouseId: string;
  readonly saving: boolean;
  readonly onSaving: (saving: boolean) => void;
  readonly onDone: (jobId: string, saved: FilledJob) => void;
  /** The job is here already: goes to it. */
  readonly onOpenJob: (jobId: string) => void;
  /** Its sheets are here: goes to where they become pallets. */
  readonly onSheets?: (number: string) => void;
}

/**
 * A new job from one photo of its old sheet: photograph, look, add. When the
 * sheets of the job are in stock already, they become pallets instead.
 */
export function JobPhoto({ warehouseId, onSheets, ...form }: JobPhotoProps) {
  const t = useTranslations("PalletsFloor.photo");
  const router = useRouter();
  const { photo, take, clear, retryUpload } = useSheetPhoto(warehouseId);
  if (!photo) return <TakePhoto onPhoto={take} />;
  if (photo.notice === "photoProcessingFailed")
    return (
      <>
        <Notice tone="warning" role="alert" title={t("unusable")} />
        <TakePhoto onPhoto={take} />
      </>
    );
  const notKept =
    photo.uploadState === "failed" || photo.uploadState === "unavailable";
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        {photo.previewUrl ? (
          <JobScanPhotoPreview
            src={photo.previewUrl}
            width={240}
            height={128}
            priority
            thumbnailClassName="h-32 w-60 rounded-md border border-border"
          />
        ) : null}
        <IconButton label={t("again")} onClick={clear}>
          <Camera aria-hidden="true" />
        </IconButton>
      </div>
      {notKept ? (
        <Notice tone="warning" title={t("notKept")}>
          {photo.uploadState === "failed" ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={retryUpload}
            >
              {t("retry")}
            </Button>
          ) : null}
        </Notice>
      ) : null}
      {photo.status === "reading" ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("reading")} />
      ) : (
        <Matched
          key={photo.key}
          {...form}
          warehouseId={warehouseId}
          onSheets={
            onSheets ??
            // The photo is done with: Back goes to what was before it.
            ((number) =>
              guardedNavigate(() => router.replace(oldSheetsPath(number))))
          }
          values={photo.values}
          photoAssetId={photo.imageAssetId}
          photoPending={photo.uploadState === "uploading"}
        />
      )}
    </div>
  );
}

/** The app looks the read values up once, then the person has them. */
function Matched({
  warehouseId,
  values,
  onOpenJob,
  ...form
}: Omit<Parameters<typeof SheetForm>[0], "read" | "products" | "today"> & {
  readonly values: Parameters<typeof sheetRead>[0];
}) {
  const t = useTranslations("PalletsFloor.photo");
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const { products, loading } = useProducts(warehouseId);
  const match = valueOf(
    useQuery(packJobRefs.sheetMatch, {
      warehouseId,
      number: values.factoryOrder ?? "",
      customerName: values.customer ?? "",
      productCode: values.productBarcodeText ?? "",
    }),
  );
  const number = values.factoryOrder?.trim() ?? "";
  const here = useQuery(
    oldSheetRefs.sheets,
    number ? { warehouseId, number } : "skip",
  );
  // Kept as it was first found: the job that is being added is not "here".
  const [found, setFound] = useState<{
    readonly read: SheetRead;
    readonly job: { readonly id: string; readonly number: string } | null;
    /** Of this job, in stock on paper. */
    readonly sheets: { readonly number: string; readonly count: number } | null;
  }>();
  if (!found && match && !loading && today !== undefined && (!number || here))
    setFound({
      read: sheetRead(values, match, products, Date.parse(today)),
      job: match.job,
      sheets: valueOf(here) ?? null,
    });
  if (!found || today === undefined)
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("reading")} />
    );
  if (found.job) {
    const { id, number } = found.job;
    return (
      <>
        <Notice title={t("here", { number })} />
        <Button className="h-14 w-full text-lg" onClick={() => onOpenJob(id)}>
          {t("openIt")}
        </Button>
      </>
    );
  }
  if (found.sheets?.count) {
    const { sheets } = found;
    return (
      <>
        <Notice title={t("sheetsHere", sheets)} />
        <Button
          className="h-14 w-full text-lg"
          onClick={() => form.onSheets(sheets.number)}
        >
          {t("toPallets")}
        </Button>
      </>
    );
  }
  return (
    <>
      {Object.values(values).some(Boolean) ? null : (
        <Notice tone="warning" title={t("unread")} />
      )}
      <SheetForm
        {...form}
        warehouseId={warehouseId}
        read={found.read}
        products={products}
        today={today}
        onOpenJob={onOpenJob}
      />
    </>
  );
}

function TakePhoto({ onPhoto }: { readonly onPhoto: (file: File) => void }) {
  const t = useTranslations("PalletsFloor.photo");
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t("subtitle")}</p>
      <StillPhotoCamera
        stopAfterCapture
        onPhoto={onPhoto}
        captureLabel={t("take")}
        fileName={() => `job-sheet-${Date.now()}.jpg`}
      />
      <div className="flex justify-center">
        <IconButton
          label={t("fromFile")}
          onClick={() => input.current?.click()}
        >
          <ImagePlus aria-hidden="true" />
        </IconButton>
        <input
          ref={input}
          type="file"
          accept="image/*"
          hidden
          aria-label={t("fromFile")}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) onPhoto(file);
          }}
        />
      </div>
    </div>
  );
}
