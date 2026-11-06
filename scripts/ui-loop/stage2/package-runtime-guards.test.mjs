import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assignmentArgs,
  validateFixture,
  validateLocation,
  validateReceipt,
} from "./package-runtime-guards.mjs";
const window = {
  warehouseId: "W",
  fixture: { unitId: "U" },
  target: {
    zoneId: "Z",
    locationId: "L",
    buildingId: "BL",
    floorId: "F",
    code: "OWNED-Z",
  },
};
const unit = { id: "U", version: 27 };
const location = { ...window.target, version: "opaque-version" };
function input() {
  return {
    warehouseId: "W",
    requestId: "12345678-1234-1234-1234-123456789012",
    units: [{ unitId: "U", version: 27, fillPercent: 100 }],
    location: {
      zoneId: "Z",
      version: "opaque-version",
      code: "OWNED-Z",
      method: "MANUAL",
    },
    sameSize: false,
    physicalConfirmed: true,
  };
}
test("only the exact owned single-unit assignment is allowed", () => {
  assert.doesNotThrow(() => assignmentArgs(input(), window, unit, location));
  for (const patch of [
    { warehouseId: "foreign" },
    { sameSize: true },
    { physicalConfirmed: false },
    { requestId: "not-a-UUID" },
    { extra: true },
  ])
    assert.throws(() =>
      assignmentArgs({ ...input(), ...patch }, window, unit, location),
    );
});
test("foreign units, stale versions, changed fullness and duplicate groups are refused", () => {
  for (const units of [
    [{ unitId: "foreign", version: 27, fillPercent: 100 }],
    [{ unitId: "U", version: 26, fillPercent: 100 }],
    [{ unitId: "U", version: 27, fillPercent: 99 }],
    [...input().units, ...input().units],
  ])
    assert.throws(() =>
      assignmentArgs({ ...input(), units }, window, unit, location),
    );
});
test("target redirects, stale versions, supports and changed verification methods are refused", () => {
  for (const patch of [
    { zoneId: "foreign" },
    { code: "OTHER" },
    { version: "stale" },
    { supportPositionId: "S" },
    { method: "SCAN" },
  ])
    assert.throws(() =>
      assignmentArgs(
        { ...input(), location: { ...input().location, ...patch } },
        window,
        unit,
        location,
      ),
    );
});
test("location identity must match every root-pinned hierarchy field", () => {
  assert.deepEqual(validateLocation({ ok: true, location }, window), location);
  for (const key of ["zoneId", "locationId", "buildingId", "floorId", "code"])
    assert.throws(() =>
      validateLocation(
        { ok: true, location: { ...location, [key]: "foreign" } },
        window,
      ),
    );
  assert.throws(() =>
    validateLocation(
      { ok: true, location: { ...location, supportPositionId: "S" } },
      window,
    ),
  );
});
function readback() {
  const requestId = input().requestId;
  const receipt = {
    _id: "A",
    warehouseId: "W",
    locationVersion: "opaque-version",
    requestId,
    orderedUnitIds: ["U"],
    placementIds: ["PL"],
    fillPercents: [100],
    sameSize: false,
    verificationMethod: "MANUAL",
    locationCode: "OWNED-Z",
    verifiedCode: "OWNED-Z",
    orderedUnits: [{ unitId: "U", sequence: 1, fillPercent: 100 }],
    ...window.target,
  };
  const pallet = {
    pallet: {
      _id: "U",
      warehouseId: "W",
      status: "STORED",
      placementId: "PL",
      sameSize: false,
      fillPercent: 100,
    },
    placement: {
      _id: "PL",
      warehouseId: "W",
      positionCode: "OWNED-Z",
      verificationMethod: "MANUAL",
      palletId: "U",
      assignmentId: "A",
      mode: "LOCATION_ONLY",
      sequence: 1,
      status: "STORED",
      ...window.target,
    },
  };
  return { receipt, pallet, requestId };
}
test("completion requires one matching real receipt and stored location-only placement", () => {
  const { receipt, pallet, requestId } = readback();
  assert.doesNotThrow(() =>
    validateReceipt(receipt, pallet, "A", requestId, window, "opaque-version"),
  );
  assert.throws(() =>
    validateReceipt(
      { ...receipt, requestId: "foreign" },
      pallet,
      "A",
      requestId,
      window,
      "opaque-version",
    ),
  );
  assert.throws(() =>
    validateReceipt(
      { ...receipt, orderedUnitIds: ["U", "OTHER"] },
      pallet,
      "A",
      requestId,
      window,
      "opaque-version",
    ),
  );
});
test("geometric coordinates and support aliases cannot be hidden in the completion readback", () => {
  const { receipt, pallet, requestId } = readback();
  for (const extra of [
    { xMm: 0 },
    { yMm: 0 },
    { zMm: 0 },
    { rotation: 0 },
    { supportPalletId: "X" },
    { supportPositionId: "X" },
    { mode: "GEOMETRIC" },
  ])
    assert.throws(() =>
      validateReceipt(
        receipt,
        { ...pallet, placement: { ...pallet.placement, ...extra } },
        "A",
        requestId,
        window,
        "opaque-version",
      ),
    );
});

function fixtureReadback() {
  const w = {
    ...window,
    run: "UIL2-TEST",
    fixture: { productId: "P", batchId: "B", unitId: "U" },
  };
  const product = {
    _id: "P",
    warehouseId: "W",
    sku: "UIL2-TEST-P01",
    name: "UIL2-TEST product",
    status: "ACTIVE",
    unit: "pieces",
    storageCondition: "ANY",
  };
  const u = {
    _id: "U",
    warehouseId: "W",
    productId: "P",
    preparationBatchId: "B",
    quantity: 1,
    storageFormat: "PALLET",
    lengthMm: 1000,
    widthMm: 1000,
    heightMm: 1000,
    status: "AWAITING_PLACEMENT",
    code: "P-OWNED",
    updatedAt: 27,
  };
  const batch = {
    batch: {
      _id: "B",
      warehouseId: "W",
      productId: "P",
      lot: "UIL2-TEST-B01",
      revision: 1,
      status: "CREATED",
      totalQuantity: 1,
      storageFormat: "PALLET",
      sameSize: true,
      simplePacking: false,
      splitMode: "CAPACITY",
      capacity: 1,
      packages: [
        {
          quantity: 1,
          lengthMm: 1000,
          widthMm: 1000,
          heightMm: 1000,
          dimensionsChecked: true,
        },
      ],
    },
    editable: true,
    units: [u],
  };
  const resolved = {
    ok: true,
    unit: {
      id: "U",
      productId: "P",
      batchId: "B",
      status: "AWAITING_PLACEMENT",
      code: "P-OWNED",
      version: 27,
    },
  };
  return { w, product, batch, pallet: { pallet: u }, resolved };
}
test("fixture readback requires the exact new checked cube and rejects an already held or unrelated unit", () => {
  const { w, product, batch, pallet, resolved } = fixtureReadback();
  assert.deepEqual(
    validateFixture(product, batch, pallet, resolved, w),
    resolved.unit,
  );
  for (const patch of [
    { status: "RESERVED" },
    { status: "STORED" },
    { retiredAt: 1 },
    { productId: "foreign" },
    { preparationBatchId: "foreign" },
    { widthMm: 999 },
    { placementId: "existing" },
  ])
    assert.throws(() =>
      validateFixture(
        product,
        batch,
        { ...pallet, pallet: { ...pallet.pallet, ...patch } },
        resolved,
        w,
      ),
    );
  assert.throws(() =>
    validateFixture(
      { ...product, status: "DRAFT" },
      batch,
      pallet,
      resolved,
      w,
    ),
  );
  assert.throws(() =>
    validateFixture(
      product,
      { ...batch, units: [...batch.units, ...batch.units] },
      pallet,
      resolved,
      w,
    ),
  );
  assert.throws(() =>
    validateFixture(
      product,
      batch,
      pallet,
      { ok: false, error: { code: "UNIT_UNAVAILABLE" } },
      w,
    ),
  );
});
