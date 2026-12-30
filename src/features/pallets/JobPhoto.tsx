"use client";

import { Camera, ImagePlus, Keyboard } from "lucide-react";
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

/**
 * The photo needs the right to read sheets, the job the right to pack, and
 * the products and jobs it is compared with the right to see the buildings.
 */
export function useMayPhotograph() {
  const mayPack = useCan("stock", "handleGoods");
  const mayScan = useCan("scanRecords", "create");
  const maySee = useCan("buildings", "read");
  return mayPack && mayScan && maySee;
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
  /** There is another way to add the job: back to it from the camera. */
  readonly onType?: (() => void) | undefined;
  readonly bar: "sticky" | "responsive";
}

/**
 * A new job from one photo of its old sheet: photograph, look, add. When the
 * sheets of the job are in stock already, they become pallets instead.
 */
export function JobPhoto({
  warehouseId,
  onSheets,
  onType,
  ...form
}: JobPhotoProps) {
  const t = useTranslations("PalletsFloor.photo");
  const router = useRouter();
  const { photo, regions, take, clear, retryUpload } =
    useSheetPhoto(warehouseId);
  const [field, setField] = useState<keyof typeof regions>();
  if (!photo) return <TakePhoto onPhoto={take} onType={onType} />;
  if (photo.notice === "photoProcessingFailed")
    return (
      <>
        <Notice tone="warning" role="alert" title={t("unusable")} />
        <TakePhoto onPhoto={take} onType={onType} />
      </>
    );
  const notKept =
    photo.uploadState === "failed" || photo.uploadState === "unavailable";
  return (
    <div
      className="sheet-review space-y-3"
      onFocusCapture={(event) => {
        const name =
          event.target.closest<HTMLElement>("[data-field]")?.dataset.field;
        if (
          name === "number" ||
          name === "deliveryOn" ||
          name === "productId" ||
          name === "customerId" ||
          name === "pieces"
        )
          setField(name);
      }}
    >
      <div className="flex items-start justify-between gap-3">
        {photo.previewUrl ? (
          <JobScanPhotoPreview
            region={(field && regions[field]) ?? null}
            src={photo.previewUrl}
            width={240}
            height={128}
            priority
            thumbnailClassName="h-32 w-60 rounded-md border border-border"
          />
        ) : null}
        {/* Beside the photo, so that the form stays where it is. */}
        <div className="flex max-h-32 min-w-0 flex-1 flex-col items-end gap-1 overflow-hidden">
          <IconButton
            label={t("again")}
            disabled={form.saving}
            onClick={() => {
              setField(undefined);
              clear();
            }}
          >
            <Camera aria-hidden="true" />
          </IconButton>
          {field && photo.status !== "reading" ? (
            <p className="line-clamp-3 text-right text-sm wrap-anywhere text-muted">
              {readAs(photo.values, field)}
            </p>
          ) : null}
        </div>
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
          notice={photo.notice}
          photoAssetId={photo.imageAssetId}
          photoPending={photo.uploadState === "uploading"}
        />
      )}
    </div>
  );
}

/** What the sheet says there, before the app made something of it. */
function readAs(
  values: Parameters<typeof sheetRead>[0],
  field: "number" | "deliveryOn" | "productId" | "customerId" | "pieces",
) {
  const said = {
    number: [values.factoryOrder],
    deliveryOn: [values.deliveryDate],
    customerId: [values.customer],
    productId: [values.partName, values.productBarcodeText],
    pieces: [values.quantity, values.factoryQuantity],
  }[field];
  return [...new Set(said.filter(Boolean))].join(" · ");
}

/** The app looks the read values up once, then the person has them. */
function Matched({
  warehouseId,
  values,
  notice,
  onOpenJob,
  ...form
}: Omit<Parameters<typeof SheetForm>[0], "read" | "products" | "today"> & {
  readonly values: Parameters<typeof sheetRead>[0];
  /** How the reading went. */
  readonly notice: string | undefined;
}) {
  const t = useTranslations("PalletsFloor.photo");
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const { products, loading, denied } = useProducts(warehouseId);
  const matched = useQuery(packJobRefs.sheetMatch, {
    warehouseId,
    number: values.factoryOrder ?? "",
    customerName: values.customer ?? "",
    productCode: values.productBarcodeText ?? "",
  });
  const match = valueOf(matched);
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
  const [wrong, setWrong] = useState(false);
  const no = [matched, here].find((answer) => answer && !answer.ok);
  const requestId = no && !no.ok ? no.requestId : denied;
  if (requestId !== undefined)
    return <LedgerPanelStatus state={{ kind: "DENIED", requestId }} />;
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
  const numberWrong = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="w-full text-muted"
      onClick={() => setWrong(true)}
    >
      {t("numberWrong")}
    </Button>
  );
  if (found.job && !wrong) {
    const { id, number } = found.job;
    return (
      <>
        <Notice title={t("here", { number })} />
        <Button className="h-14 w-full text-lg" onClick={() => onOpenJob(id)}>
          {t("openIt")}
        </Button>
        {numberWrong}
      </>
    );
  }
  if (found.sheets?.count && !wrong) {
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
        {numberWrong}
      </>
    );
  }
  return (
    <>
      {notice === "aiRateLimited" ? (
        <Notice tone="warning" title={t("tooMany")} />
      ) : Object.values(values).some(Boolean) ? (
        notice === "aiFailed" ? (
          <Notice tone="warning" title={t("onlyBars")} />
        ) : null
      ) : (
        <Notice tone="warning" title={t("unread")} />
      )}
      <SheetForm
        {...form}
        warehouseId={warehouseId}
        read={found.read}
        products={products}
        today={today}
        onOpenJob={onOpenJob}
        numberWrong={wrong}
      />
    </>
  );
}

function TakePhoto({
  onPhoto,
  onType,
}: {
  readonly onPhoto: (file: File) => void;
  readonly onType: (() => void) | undefined;
}) {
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
      <div className="flex justify-center gap-2">
        {onType ? (
          <Button type="button" variant="ghost" size="sm" onClick={onType}>
            <Keyboard aria-hidden="true" />
            {t("typeInstead")}
          </Button>
        ) : null}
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
