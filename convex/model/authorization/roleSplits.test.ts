import { describe, expect, it } from "vitest";

import { CODE, isTenantCode } from "./featureRegistry";
import {
  HR_SPLIT_CODES,
  LAYOUT_EDIT_CODE,
  OPERATIONS_CODE,
  OPERATIONS_SPLIT,
  RETIRED_CODES,
  ROLE_SPLITS,
  UNLISTED_CODE_LIMIT,
  comparableCodes,
  isBridged,
  missingMarkers,
  splitGranting,
  withBridgedCodes,
} from "./roleSplits";

const READ = CODE.buildings.read;

describe("every split", () => {
  it("has its own marker, source and targets", () => {
    for (const pick of [
      ROLE_SPLITS.map(({ marker }) => marker),
      ROLE_SPLITS.map(({ source }) => source),
      ROLE_SPLITS.flatMap(({ targets }) => targets),
    ])
      expect(new Set(pick).size).toBe(pick.length);
  });

  it("gives a bridged role its targets, a split one nothing, and neither the source", () => {
    for (const split of ROLE_SPLITS) {
      const { marker, source, targets } = split;
      expect(isBridged({}, split)).toBe(true);
      expect(isBridged({ [marker]: 1 }, split)).toBe(false);
      expect(withBridgedCodes([source], {})).toEqual([source, ...targets]);
      expect(withBridgedCodes([source], { [marker]: 1 })).toEqual([source]);
      expect(withBridgedCodes(targets, {})).toEqual(targets);
      // Never listed twice, whichever targets a role already stores.
      expect(withBridgedCodes([targets[0]!, source], {})).toEqual([
        targets[0],
        source,
        ...targets.slice(1),
      ]);
      expect(splitGranting(source)).toBeUndefined();
      for (const target of targets) expect(splitGranting(target)).toBe(split);
    }
  });

  it("ends for a role once it has every marker", () => {
    const markers = missingMarkers(7);
    expect(markers).toEqual(
      Object.fromEntries(ROLE_SPLITS.map(({ marker }) => [marker, 7])),
    );
    expect(missingMarkers(8, markers)).toEqual({});
    for (const split of ROLE_SPLITS)
      expect(isBridged(markers, split)).toBe(false);
  });
});

describe("the Finished Goods operations split (#353)", () => {
  it("names the two codes the split separates", () => {
    expect([LAYOUT_EDIT_CODE, OPERATIONS_CODE]).toEqual([
      "masterData.storageLayout.manage",
      "finishedGoods.operations.manage",
    ]);
    expect(splitGranting(OPERATIONS_CODE)).toBe(OPERATIONS_SPLIT);
    expect(splitGranting(READ)).toBeUndefined();
  });

  it("lets a role saved before the split keep daily work through its layout grant", () => {
    expect(withBridgedCodes([READ, LAYOUT_EDIT_CODE], {})).toEqual([
      READ,
      LAYOUT_EDIT_CODE,
      OPERATIONS_CODE,
    ]);
    // Without layout editing there was no daily work to keep.
    expect(withBridgedCodes([READ], {})).toEqual([READ]);
  });

  it("keeps a split role's cells exactly as saved, in both directions", () => {
    const split = { operationsSplitAt: 1 };
    for (const codes of [
      [READ, LAYOUT_EDIT_CODE],
      [READ, OPERATIONS_CODE],
    ])
      expect(withBridgedCodes(codes, split)).toEqual(codes);
  });
});

describe("comparing a stored role with its defaults", () => {
  const ALL = [...HR_SPLIT_CODES, ...RETIRED_CODES];

  it("ignores exactly the HR codes this version does not list", () => {
    expect(new Set(ALL).size).toBe(12);
    expect(UNLISTED_CODE_LIMIT).toBe(ALL.length);
    expect(comparableCodes([READ, ...ALL])).toEqual([
      READ,
      ...ALL.filter(isTenantCode),
    ]);
  });

  it("keeps any other unknown code, so the role still counts as customized", () => {
    expect(comparableCodes([READ, "hr.legacy.unknown"])).toEqual([
      READ,
      "hr.legacy.unknown",
    ]);
  });
});
