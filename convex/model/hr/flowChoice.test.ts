import { describe, expect, it } from "vitest";
import { FLOW_CHOICES, flowChoice, type FlowChoice } from "./flowChoice";

describe("which choice saved approval steps are", () => {
  it("knows its own three, and the team lead when nothing is saved", () => {
    expect(flowChoice(null)).toBe("LEAD");
    for (const choice of Object.keys(FLOW_CHOICES) as FlowChoice[])
      expect(flowChoice(FLOW_CHOICES[choice].map((type) => ({ type })))).toBe(
        choice,
      );
  });
  it.each([
    [[]],
    [["HR", "SUPERVISOR"]],
    [["SUPERVISOR", "DEPARTMENT_MANAGER", "HR"]],
    [["USERS"]],
  ])("calls %j custom instead of the nearest choice", (types) => {
    expect(flowChoice(types.map((type) => ({ type })))).toBe("CUSTOM");
  });
});
