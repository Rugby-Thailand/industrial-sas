// Pure Stage 2 checks. No network, browser, authentication or backend mutation.
import { createHash } from "node:crypto";
export const digest = (value) =>
  createHash("sha256").update(value).digest("hex");
export function requireThat(value, message) {
  if (!value) throw Error(message);
}
export function exactKeys(value, keys) {
  return (
    Boolean(value && typeof value === "object" && !Array.isArray(value)) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
export function assignmentArgs(args, window, unit, location) {
  requireThat(
    exactKeys(args, [
      "warehouseId",
      "requestId",
      "units",
      "location",
      "sameSize",
      "physicalConfirmed",
    ]),
    "Unexpected assignment fields",
  );
  requireThat(
    args.warehouseId === window.warehouseId &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        args.requestId,
      ) &&
      args.sameSize === false &&
      args.physicalConfirmed === true,
    "Assignment ownership or confirmation differs",
  );
  requireThat(
    Array.isArray(args.units) &&
      args.units.length === 1 &&
      exactKeys(args.units[0], ["unitId", "version", "fillPercent"]) &&
      args.units[0].unitId === unit.id &&
      args.units[0].version === unit.version &&
      args.units[0].fillPercent === 100,
    "Assignment unit/version/fullness differs",
  );
  requireThat(
    exactKeys(args.location, ["zoneId", "version", "code", "method"]) &&
      args.location.zoneId === window.target.zoneId &&
      args.location.version === location.version &&
      args.location.code === window.target.code &&
      args.location.method === "MANUAL",
    "Assignment target/version differs",
  );
}
export function validateFixture(product, detail, pallet, resolved, window) {
  const f = window.fixture;
  requireThat(
    product._id === f.productId &&
      product.warehouseId === window.warehouseId &&
      product.sku === `${window.run}-P01`.toUpperCase() &&
      product.name === `${window.run} product` &&
      product.status === "ACTIVE" &&
      product.unit === "pieces" &&
      product.storageCondition === "ANY",
    "Owned active product readback differs",
  );
  const b = detail.batch;
  requireThat(
    b._id === f.batchId &&
      b.productId === f.productId &&
      b.warehouseId === window.warehouseId &&
      b.lot === `${window.run}-B01` &&
      b.revision === 1 &&
      b.status === "CREATED" &&
      b.totalQuantity === 1 &&
      b.storageFormat === "PALLET" &&
      b.sameSize === true &&
      b.simplePacking === false &&
      b.splitMode === "CAPACITY" &&
      b.capacity === 1 &&
      Array.isArray(b.packages) &&
      b.packages.length === 1 &&
      detail.editable === true &&
      detail.units?.length === 1 &&
      detail.units[0]._id === f.unitId,
    "Owned single-unit batch readback differs",
  );
  const pack = b.packages[0];
  requireThat(
    exactKeys(pack, [
      "quantity",
      "lengthMm",
      "widthMm",
      "heightMm",
      "dimensionsChecked",
    ]) &&
      pack.quantity === 1 &&
      pack.lengthMm === 1000 &&
      pack.widthMm === 1000 &&
      pack.heightMm === 1000 &&
      pack.dimensionsChecked === true,
    "Checked cube batch differs",
  );
  const u = pallet.pallet;
  requireThat(
    u._id === f.unitId &&
      u.productId === f.productId &&
      u.preparationBatchId === f.batchId &&
      u.warehouseId === window.warehouseId &&
      u.quantity === 1 &&
      u.storageFormat === "PALLET" &&
      u.lengthMm === 1000 &&
      u.widthMm === 1000 &&
      u.heightMm === 1000 &&
      u.status === "AWAITING_PLACEMENT" &&
      !u.retiredAt &&
      !u.placementId &&
      !pallet.placement &&
      !pallet.activeMove &&
      resolved.ok === true &&
      resolved.unit.id === f.unitId &&
      resolved.unit.productId === f.productId &&
      resolved.unit.batchId === f.batchId &&
      resolved.unit.status === "AWAITING_PLACEMENT" &&
      resolved.unit.code === u.code &&
      resolved.unit.version === u.updatedAt,
    "Owned unit is not freshly eligible",
  );
  return resolved.unit;
}
export function validateLocation(result, window) {
  requireThat(result.ok === true, "Location resolver refused");
  const location = result.location;
  requireThat(
    ["zoneId", "locationId", "buildingId", "floorId", "code"].every(
      (key) => location[key] === window.target[key],
    ) &&
      !location.supportPositionId &&
      typeof location.version === "string" &&
      location.version.length > 0,
    "Resolved location differs from pinned target",
  );
  return location;
}
export function validateReceipt(
  receipt,
  pallet,
  assignmentId,
  requestId,
  window,
  locationVersion,
) {
  const u = window.fixture.unitId;
  requireThat(
    receipt._id === assignmentId &&
      receipt.warehouseId === window.warehouseId &&
      receipt.locationVersion === locationVersion &&
      !receipt.supportPositionId &&
      receipt.requestId === requestId &&
      receipt.orderedUnitIds?.length === 1 &&
      receipt.orderedUnitIds[0] === u &&
      receipt.placementIds?.length === 1 &&
      receipt.fillPercents?.length === 1 &&
      receipt.fillPercents[0] === 100 &&
      receipt.sameSize === false &&
      receipt.verificationMethod === "MANUAL" &&
      receipt.locationCode === window.target.code &&
      receipt.verifiedCode === window.target.code &&
      receipt.orderedUnits?.length === 1 &&
      receipt.orderedUnits[0].unitId === u &&
      receipt.orderedUnits[0].sequence === 1 &&
      receipt.orderedUnits[0].fillPercent === 100 &&
      ["zoneId", "locationId", "buildingId", "floorId"].every(
        (key) => receipt[key] === window.target[key],
      ),
    "Assignment receipt does not match the one owned unit and target",
  );
  const p = pallet.placement;
  requireThat(
    pallet.pallet._id === u &&
      pallet.pallet.warehouseId === window.warehouseId &&
      pallet.pallet.status === "STORED" &&
      pallet.pallet.placementId === receipt.placementIds[0] &&
      pallet.pallet.sameSize === false &&
      pallet.pallet.fillPercent === 100 &&
      p?._id === receipt.placementIds[0] &&
      p.palletId === u &&
      p.warehouseId === window.warehouseId &&
      p.positionCode === window.target.code &&
      p.verificationMethod === "MANUAL" &&
      p.assignmentId === assignmentId &&
      p.mode === "LOCATION_ONLY" &&
      p.sequence === 1 &&
      p.status === "STORED" &&
      ["zoneId", "locationId", "buildingId", "floorId"].every(
        (key) => p[key] === window.target[key],
      ) &&
      ![
        "xMm",
        "yMm",
        "zMm",
        "rotation",
        "supportPalletId",
        "supportPositionId",
      ].some((key) => Object.hasOwn(p, key)),
    "Stored placement differs or unexpectedly contains geometry/supports",
  );
}
