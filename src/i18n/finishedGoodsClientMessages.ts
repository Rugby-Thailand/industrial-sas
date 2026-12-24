import { pickMessages, type MessageNamespace } from "./clientMessages";
import type { MessageCatalogue } from "./messages";

export const storageLookupKeys = [
  "clearLocation",
  "filterByLocation",
  "locationInAnotherWarehouse",
  "locationLookupDescription",
  "noUnitsAtLocation",
  "selectedLocation",
  "showWarehouseUnits",
] as const satisfies readonly (keyof MessageCatalogue["StorageLayouts"])[];

export const barcodeScannerKeys = [
  "barcodeCrop",
  "barcodeCropHint",
  "barcodeImageConfirm",
  "barcodeImageDECODER",
  "barcodeImageIMAGE",
  "barcodeImageMultiple",
  "barcodeImageNotFound",
  "barcodeImagePIXELS",
  "barcodeImagePreview",
  "barcodeImagePrivacy",
  "barcodeImageRead",
  "barcodeImageReading",
  "barcodeImageRecovery",
  "barcodeImageReview",
  "barcodeImageReviewHint",
  "barcodeImageSIZE",
  "barcodeImageTYPE",
  "barcodeImageUNAVAILABLE",
  "barcodeImageUse",
  "barcodeImageView",
  "cameraDecoderError",
  "cameraError",
  "cameraPermission",
  "cameraPreview",
  "cancel",
  "chooseBarcodeImage",
  "closeCamera",
  "cropBarcodeImage",
  "flashlight",
  "flashlightError",
  "pointCamera",
  "readBarcodeImage",
  "readLocationAi",
  "repeatTicketLabel",
  "retryCamera",
  "scanAgain",
  "scanField",
  "scannedCode",
  "startCamera",
  "startingCamera",
  "stopCamera",
  "verificationFailed",
] as const satisfies readonly (keyof MessageCatalogue["JobScan"])[];

export const customerPickerKeys = [
  "clearSearch",
  "pickerEmptyPage",
] as const satisfies readonly (keyof MessageCatalogue["Customers"])[];

const base = [
  "App",
  "Workspace",
  "Navigation",
  "Pagination",
  "Panel",
  "WriteError",
] as const;
const inventory = [...base, "FinishedGoods"] as const;
const jobScans = [...base, "AuthorizationRefusal", "JobScan"] as const;

const WORKFLOWS = {
  catalogue: [...inventory, "JobScan", "Table"],
  product: inventory,
  packing: [...inventory, "CustomerWork"],
  pallet: inventory,
  stack: inventory,
  jobScan: jobScans,
  jobScanRecords: [...jobScans, "CustomerWork"],
  packageScan: inventory,
  inventoryDashboard: [
    ...base,
    "AuthorizationRefusal",
    "FilterCalendar",
    "InventoryDashboard",
    "Table",
  ],
} as const satisfies Record<string, readonly MessageNamespace[]>;

export type FinishedGoodsMessageWorkflow = keyof typeof WORKFLOWS;

export const viewOnlyKeys = [
  "view-only-access",
  "you-can-view-products-and-storage-units-creating-or-changing-records-req",
] as const satisfies readonly (keyof MessageCatalogue["FinishedGoods"]["copy"])[];

function pickGroup<T, K extends keyof T>(source: T, keys: readonly K[]) {
  return Object.fromEntries(keys.map((key) => [key, source[key]])) as Pick<
    T,
    K
  >;
}

export function pickFinishedGoodsRouteMessages(
  catalogue: Readonly<Record<string, unknown>>,
  workflow: FinishedGoodsMessageWorkflow,
) {
  // Keep whole workflow namespaces for flat feature copy and server error
  // codes. Only cross-workflow controls with bounded vocabularies pick keys.
  const messages = pickMessages(catalogue, WORKFLOWS[workflow]);
  switch (workflow) {
    case "catalogue": {
      const { StorageLayouts } = pickMessages(catalogue, ["StorageLayouts"]);
      return {
        ...messages,
        StorageLayouts: pickGroup(StorageLayouts, storageLookupKeys),
      };
    }
    case "jobScan": {
      const { FinishedGoods } = pickMessages(catalogue, ["FinishedGoods"]);
      return {
        ...messages,
        FinishedGoods: { copy: pickGroup(FinishedGoods.copy, viewOnlyKeys) },
      };
    }
    case "product":
    case "jobScanRecords": {
      const { Customers } = pickMessages(catalogue, ["Customers"]);
      return {
        ...messages,
        Customers: pickGroup(Customers, customerPickerKeys),
      };
    }
    case "pallet":
    case "packageScan": {
      const { JobScan } = pickMessages(catalogue, ["JobScan"]);
      return { ...messages, JobScan: pickGroup(JobScan, barcodeScannerKeys) };
    }
    default:
      return messages;
  }
}
