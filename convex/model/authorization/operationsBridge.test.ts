import { describe, expect, it } from "vitest";

import { CODE } from "./featureRegistry";
import {
  LAYOUT_EDIT_CODE,
  OPERATIONS_CODE,
  bridgedSourceOf,
  isBridgedRole,
  withBridgedOperations,
} from "./operationsBridge";

const READ = CODE.buildings.read;

describe("the Finished Goods operations bridge (#353)", () => {
  it("names the two codes the split separates", () => {
    expect([LAYOUT_EDIT_CODE, OPERATIONS_CODE]).toEqual([
      "masterData.storageLayout.manage",
      "finishedGoods.operations.manage",
    ]);
    expect(bridgedSourceOf(OPERATIONS_CODE)).toBe(LAYOUT_EDIT_CODE);
    expect(bridgedSourceOf(LAYOUT_EDIT_CODE)).toBeUndefined();
    expect(bridgedSourceOf(READ)).toBeUndefined();
  });

  it("lets a role saved before the split keep daily work through its layout grant", () => {
    const legacy = {};
    expect(isBridgedRole(legacy)).toBe(true);
    expect(withBridgedOperations([READ, LAYOUT_EDIT_CODE], legacy)).toEqual([
      READ,
      LAYOUT_EDIT_CODE,
      OPERATIONS_CODE,
    ]);
    // Without layout editing there was no daily work to keep.
    expect(withBridgedOperations([READ], legacy)).toEqual([READ]);
    // Never listed twice.
    expect(
      withBridgedOperations([READ, LAYOUT_EDIT_CODE, OPERATIONS_CODE], legacy),
    ).toEqual([READ, LAYOUT_EDIT_CODE, OPERATIONS_CODE]);
  });

  it("keeps a split role's cells exactly as saved, in both directions", () => {
    const split = { operationsSplitAt: 1 };
    expect(isBridgedRole(split)).toBe(false);
    expect(withBridgedOperations([READ, LAYOUT_EDIT_CODE], split)).toEqual([
      READ,
      LAYOUT_EDIT_CODE,
    ]);
    expect(withBridgedOperations([READ, OPERATIONS_CODE], split)).toEqual([
      READ,
      OPERATIONS_CODE,
    ]);
  });

  it("grants layout editing to nobody who holds only daily work", () => {
    expect(withBridgedOperations([READ, OPERATIONS_CODE], {})).toEqual([
      READ,
      OPERATIONS_CODE,
    ]);
  });
});
