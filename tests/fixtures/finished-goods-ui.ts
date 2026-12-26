import type { FunctionReturnType } from "convex/server";
import type { TenantFunctionOutcome } from "../../convex/lib/tenantFunctions";
import type { refusal, written } from "../../convex/lib/writeEnvelope";
import type { RefValue } from "@/lib/convex/clientRef";
import type {
  CatalogueUnit,
  Product,
  FinishedGoodsRows,
  fgRefs,
} from "@/lib/convex/finishedGoodsApi";

export const finishedGoodProduct: Product = {
  _id: "product-a",
  _creationTime: 1000,
  orgId: "org-a",
  warehouseId: "warehouse-a",
  sku: "FG-001",
  name: "Packaging cartons",
  unit: "pieces",
  storageFormat: "PALLET",
  defaultQuantity: 500,
  storageCondition: "ANY",
  status: "ACTIVE",
  createdAt: 1000,
  createdByUserId: "user-a",
  updatedAt: 1000,
  updatedByUserId: "user-a",
};
/** A pallet as it is saved, without what the catalogue adds of its product. */
type Pallet = Omit<
  CatalogueUnit,
  "productName" | "sku" | "unit" | "storageFormat"
>;
const finishedGoodPallet: Pallet = {
  _id: "pallet-a",
  _creationTime: 1000,
  orgId: "org-a",
  warehouseId: "warehouse-a",
  productId: "product-a",
  code: "P-001",
  quantity: 500,
  lot: "LOT-001",
  status: "AWAITING_MEASUREMENT",
  createdAt: 1000,
  createdByUserId: "user-a",
  updatedAt: 1000,
  updatedByUserId: "user-a",
};
/**
 * Test source rows, in the shape the catalogue renders. The pagination test
 * adapter derives `catalogue:page`/`summary` responses from them.
 */
export type FinishedGoodsList = {
  products: FinishedGoodsRows["products"][number][];
  pallets: FinishedGoodsRows["pallets"][number][];
};
export const finishedGoodsList: FinishedGoodsList = {
  products: [finishedGoodProduct],
  pallets: [
    {
      ...finishedGoodPallet,
      productName: finishedGoodProduct.name,
      sku: finishedGoodProduct.sku,
      unit: finishedGoodProduct.unit,
      storageFormat: finishedGoodProduct.storageFormat,
    },
  ],
};
export const querySuccess = <T>(value: T): TenantFunctionOutcome<T> => ({
  ok: true,
  requestId: "test-query",
  value,
});
/** A read the server refused for this user. */
export const queryDenied = (
  requestId: string,
): TenantFunctionOutcome<never> => ({
  ok: false,
  requestId,
  denial: {
    kind: "AUTHORIZATION_DENIED",
    code: "AUTHORIZATION_DENIED",
    requestId,
    message:
      "This request was denied. Quote the request ID when asking for help.",
  },
});
type WriteOutcome = TenantFunctionOutcome<
  ReturnType<typeof written> | ReturnType<typeof refusal>
>;
export const writeSuccess = (documentId: string): WriteOutcome => ({
  ok: true,
  requestId: "test-write",
  value: { written: true, documentId, replayed: false },
});
export const writeFailure = (code: string, field?: string): WriteOutcome => ({
  ok: true,
  requestId: "test-write",
  value: { written: false, error: { code, ...(field ? { field } : {}) } },
});
// Keep mock envelopes compatible with the client references used by the real UI.
export const savedProductOutcome: FunctionReturnType<
  typeof fgRefs.saveProduct
> = writeSuccess("product-a");

/** Measured, and waiting for a spot. */
export const measuredPallet: Pallet = {
  ...finishedGoodPallet,
  status: "AWAITING_PLACEMENT",
  lengthMm: 1200,
  widthMm: 1000,
  heightMm: 1400,
};

type UnitPlace = NonNullable<RefValue<typeof fgRefs.getPallet>>;
/** What the batch page reads of a unit without a spot. */
export const waitingUnitPlace: UnitPlace = {
  placement: null,
  destination: null,
  carriesPallet: false,
};
/** The same of a unit that stands on a floor. */
export const storedUnitPlace: UnitPlace = {
  placement: {
    _id: "placement-a",
    _creationTime: 1000,
    orgId: "org-a",
    warehouseId: "warehouse-a",
    palletId: "pallet-a",
    buildingId: "building-a",
    floorId: "floor-a",
    zoneId: "zone-a",
    locationId: "location-a",
    positionCode: "P01",
    qrValue: "ISAS:FG-POSITION:1:warehouse-a:P01",
    xMm: 100,
    yMm: 200,
    zMm: 0,
    widthMm: 1000,
    depthMm: 1200,
    heightMm: 1400,
    rotation: 0,
    status: "STORED",
    createdAt: 1000,
    createdByUserId: "user-a",
    updatedAt: 1000,
    updatedByUserId: "user-a",
  },
  destination: {
    buildingCode: "BLDG-A",
    floorNumber: 4,
    locationName: "FG-1",
    zone: {
      widthMm: 2000,
      depthMm: 2000,
      maxStackHeightMm: 3000,
      baseElevationMm: 0,
    },
    occupied: [],
  },
  carriesPallet: false,
};

import type { WorkspaceContextValue } from "@/components/providers/WorkspaceProvider";
export const finishedGoodsWorkspace: WorkspaceContextValue = {
  readiness: { kind: "READY_TO_QUERY" },
  authenticated: true,
  organization: {
    id: "org-a",
    name: "Warehouse team",
    timezone: "Asia/Bangkok",
  },
  warehouses: [{ id: "warehouse-a", code: "QA", name: "QA Warehouse" }],
  selectedWarehouseId: "warehouse-a",
  queryWarehouseId: "warehouse-a",
  selectable: true,
  complete: true,
  loading: false,
  failed: false,
  denied: false,
  permissionsReady: true,
  // Floor staff: daily Finished Goods work without layout editing (#353).
  navigationPermissions: [
    "masterData.storageLayout.read",
    "finishedGoods.operations.manage",
    "stock.pallets.move",
  ],
  selectWarehouse: () => {},
};
