import { describe, expect, it } from "vitest";

import {
  BUILT,
  changedRules,
  FLOW_RULES,
  flowRules,
  offersPresets,
  PRESET_IDS,
  presetChoice,
  presetOf,
  PRESETS,
  type FlowRule,
} from "./flow";

const ALL: readonly FlowRule[] = FLOW_RULES.map(({ id }) => id);

describe("the rules of the floor", () => {
  it("keeps what an old row did: scan to finish is must, else it can be skipped", () => {
    for (const row of [null, {}, { scanLabels: false }]) {
      const { scan, label } = flowRules(row);
      expect({ scan, label }).toEqual({ scan: "skip", label: "skip" });
    }
    const { scan, label, ...rest } = flowRules({ scanLabels: true });
    expect({ scan, label }).toEqual({ scan: "must", label: "must" });
    const { scan: _s, label: _l, ...plain } = flowRules(null);
    expect(rest).toEqual(plain);
  });

  it("lets a chosen rule win over the old switch, one by one", () => {
    expect(
      flowRules({ scanLabels: true, flow: { scan: "off" } }),
    ).toMatchObject({ scan: "off", label: "must" });
    expect(
      flowRules({ scanLabels: false, flow: { scan: "must" } }),
    ).toMatchObject({ scan: "must", label: "skip" });
  });

  it("switches a rule off with the one above it, and brings it back", () => {
    const flow = {
      store: "off",
      label: "must",
      plan: "off",
      order: "must",
    } as const;
    expect(flowRules({ flow })).toMatchObject({
      deep: "off",
      label: "off",
      count: "off",
      height: "off",
      order: "off",
    });
    expect(flowRules({ scanLabels: true, flow })).toMatchObject({
      label: "off",
      scan: "must",
    });
    expect(flowRules({ flow: { ...flow, store: "skip" } })).toMatchObject({
      label: "must",
    });
  });

  it("has the three sets of the design", () => {
    for (const preset of PRESET_IDS) {
      expect(flowRules({ flow: PRESETS[preset] })).toEqual(PRESETS[preset]);
      expect(presetOf(PRESETS[preset], ALL)).toBe(preset);
    }
    expect(PRESETS.simple).toEqual(flowRules(null));
    expect(presetOf({ ...PRESETS.simple, count: "must" }, ALL)).toBeUndefined();
    expect(presetChoice("careful")).toEqual({
      next: "skip",
      store: "must",
      label: "must",
      count: "skip",
      scan: "must",
    });
  });

  it("offers the sets only when what is built tells them apart", () => {
    expect(offersPresets()).toBe(true);
    expect(offersPresets(["scan"])).toBe(false);
    expect(offersPresets(["scan", "next"])).toBe(true);
    expect(offersPresets(["scan", "store", "label", "count"])).toBe(true);
    expect(BUILT).toEqual(["next", "store", "label", "count", "scan"]);
  });

  it("counts only the rules that a choice changes", () => {
    expect(changedRules({ scanLabels: true }, { scan: "must" })).toEqual([]);
    expect(changedRules({ scanLabels: true }, { scan: "skip" })).toEqual([
      "scan",
    ]);
  });
});
