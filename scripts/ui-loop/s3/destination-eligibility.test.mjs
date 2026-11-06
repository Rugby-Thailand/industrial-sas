import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyPosition, emptyFloor } from "./destination-eligibility.mjs";

const candidate = {
  supportPositionId: "owned-proposal-position",
  support: { xMm: 2000, yMm: 2000, widthMm: 2000, depthMm: 2000 },
};
const zone = { occupied: [], unmeasuredPalletCount: 0 };
test("a floor destination requires an entirely empty measured zone and no pallet support", () => {
  assert.equal(emptyFloor({ zoneId: "floor-zone" }, zone), true);
  assert.equal(
    emptyFloor(
      { zoneId: "floor-zone" },
      { ...zone, occupied: [{ status: "RESERVED" }] },
    ),
    false,
  );
  assert.equal(
    emptyFloor({ zoneId: "floor-zone" }, { ...zone, unmeasuredPalletCount: 1 }),
    false,
  );
  assert.equal(
    emptyFloor({ zoneId: "floor-zone", supportPalletId: "existing" }, zone),
    false,
  );
});
test("a free position remains eligible when a different position in its zone is occupied", () => {
  assert.equal(
    emptyPosition(candidate, {
      ...zone,
      occupied: [{ xMm: 0, yMm: 0, widthMm: 2000, depthMm: 2000 }],
    }),
    true,
  );
});
test("one millimetre of overlapping reserved space blocks the entire proposed position", () => {
  assert.equal(
    emptyPosition(candidate, {
      ...zone,
      occupied: [
        {
          xMm: 3999,
          yMm: 3999,
          widthMm: 1000,
          depthMm: 1000,
          status: "RESERVED",
        },
      ],
    }),
    false,
  );
});
test("unknown occupancy and pallet supports cannot establish an empty destination position", () => {
  assert.equal(
    emptyPosition(candidate, { ...zone, unmeasuredPalletCount: 1 }),
    false,
  );
  assert.equal(
    emptyPosition({ ...candidate, supportPalletId: "existing-unit" }, zone),
    false,
  );
  assert.equal(
    emptyPosition(candidate, {
      ...zone,
      occupied: [{ xMm: NaN, yMm: 0, widthMm: 1000, depthMm: 1000 }],
    }),
    false,
  );
});
