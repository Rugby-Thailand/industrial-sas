"use client";

import { OpenWorkScreen } from "@/features/finishedGoods/OpenWorkScreen";
import { querySuccess } from "@tests/fixtures/finished-goods-ui";
import { PackingReadFixtureContext } from "./storageConvexStub";
import { CatalogueWorkspaceContext } from "./storageWorkspaceStub";

const HOUR = 3_600_000;
// Rendered ages are relative to the browser clock, so rows are placed
// relative to it as well; every row is synthetic.
const now = Date.now();
const at = (role: "SOURCE" | "TARGET" | "RESERVED", position: string) => ({
  role,
  buildingId: "fixture-building-a",
  buildingCode: "BLDG-A",
  floorId: "fixture-floor-a1",
  floorNumber: 1,
  zoneLabel: "FG-A",
  positionCode: position,
});
const row = (
  key: string,
  state: string,
  palletId: string,
  palletCode: string,
  extra: Record<string, unknown>,
) => ({
  key,
  state,
  palletId,
  palletCode,
  quantity: 10,
  product: { _id: "fixture-product", sku: "FG-001", name: "Boxes" },
  owner: null,
  locations: [],
  ...extra,
});
const queue = querySuccess({
  groups: {
    measure: [],
    place: [],
    reserved: [
      row(
        "unit:fixture-intake-stored",
        "RESERVED",
        "fixture-intake-stored",
        "P-002",
        {
          since: now - 3 * HOUR,
          owner: { name: "Fixture A", mine: true },
          locations: [at("RESERVED", "POS-000010")],
        },
      ),
    ],
    moving: [
      row("move:fixture-legacy", "IN_TRANSIT", "fixture-legacy", "P-101", {
        moveId: "fixture-move-legacy",
        since: now - 30 * HOUR,
        pickupUnknown: true,
        owner: { name: "Somchai", mine: false },
        locations: [at("SOURCE", "POS-000001"), at("TARGET", "POS-000002")],
      }),
      row("move:fixture-picked", "IN_TRANSIT", "fixture-picked", "P-102", {
        moveId: "fixture-move-picked",
        since: now - 2 * HOUR,
        owner: { name: "Fixture A", mine: true },
        locations: [at("SOURCE", "POS-000003"), at("TARGET", "POS-000004")],
      }),
    ],
    issue: [
      row("move:fixture-issue", "IN_TRANSIT", "fixture-issue", "P-103", {
        moveId: "fixture-move-issue",
        since: now - 26 * HOUR,
        pickupUnknown: true,
        issue: "Forklift down",
        owner: { name: "Fixture A", mine: true },
        locations: [at("SOURCE", "POS-000005"), at("TARGET", "POS-000006")],
      }),
    ],
  },
  limit: 50,
  truncated: {
    measure: false,
    place: false,
    reserved: false,
    moving: true,
    issue: true,
  },
});

const read = (name: string) =>
  name === "finishedGoods/openWork:openWork" ? queue : undefined;

export function OpenWorkFixture() {
  return (
    <CatalogueWorkspaceContext.Provider value={true}>
      <PackingReadFixtureContext.Provider value={read}>
        <OpenWorkScreen />
      </PackingReadFixtureContext.Provider>
    </CatalogueWorkspaceContext.Provider>
  );
}
