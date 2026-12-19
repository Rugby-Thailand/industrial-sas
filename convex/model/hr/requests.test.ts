import { expect, it } from "vitest";
import {
  authorizeStep,
  buildSteps,
  delegationCovers,
  documentNumber,
  nextState,
} from "./requests";

const users = (label: string, ...candidates: string[]) => ({
  label,
  lane: "USERS" as const,
  candidates,
});
it("routes around conflicts, falls back to HR and drops repeats", () => {
  const steps = buildSteps(
    [
      users("SUPERVISOR", "boss"),
      users("DEPARTMENT_MANAGER", "boss"),
      users("LEVEL", "me"),
      { label: "HR", lane: "HR", candidates: [] },
      users("POSITION", "md"),
    ],
    new Set(["me"]),
  );
  expect(steps.map((step) => [step.label, step.lane])).toEqual([
    ["SUPERVISOR", "USERS"],
    ["LEVEL", "HR"],
    ["POSITION", "USERS"],
  ]);
});
const base = {
  status: "PENDING" as const,
  expectedStatus: "PENDING" as const,
  version: 2,
  expectedVersion: 2,
  step: { label: "S", lane: "USERS" as const, approverUserIds: ["boss"] },
  actorUserId: "boss",
  actorIsHr: false,
  delegatorUserIds: [],
  conflictedUserIds: new Set(["me"]),
  reason: undefined,
  reasonRequired: false,
};
it("authorizes only the current approver, their delegate or HR", () => {
  const code = (change: Partial<Parameters<typeof authorizeStep>[0]>) => {
    const result = authorizeStep({ ...base, ...change });
    return result.ok ? (result.value.onBehalfOfUserId ?? "OK") : result.error;
  };
  expect(code({})).toBe("OK");
  expect(code({ expectedVersion: 1 })).toBe("VERSION_CONFLICT");
  expect(code({ status: "APPROVED" })).toBe("REQUEST_NOT_PENDING");
  expect(code({ actorUserId: "me", delegatorUserIds: ["boss"] })).toBe(
    "SELF_REVIEW",
  );
  expect(code({ actorUserId: "x" })).toBe("NOT_CURRENT_APPROVER");
  expect(code({ actorUserId: "x", actorIsHr: true })).toBe(
    "NOT_CURRENT_APPROVER",
  );
  expect(code({ actorUserId: "x", delegatorUserIds: ["boss"] })).toBe("boss");
  expect(code({ reasonRequired: true, reason: "  " })).toBe("REASON_REQUIRED");
  const hr = { label: "HR", lane: "HR" as const, approverUserIds: [] };
  expect(code({ step: hr, actorIsHr: true })).toBe("OK");
  expect(code({ step: hr })).toBe("NOT_CURRENT_APPROVER");
});
it("advances one step at a time", () => {
  expect(nextState("APPROVED", 0, 2)).toEqual({
    status: "PENDING",
    currentStep: 1,
  });
  expect(nextState("APPROVED", 1, 2).status).toBe("APPROVED");
  expect(nextState("REJECTED", 0, 2).status).toBe("REJECTED");
});
it("bounds delegations and numbers documents", () => {
  const row = { fromDate: "2026-12-01", toDate: "2026-12-05" };
  expect(delegationCovers(row, "2026-12-05", "EXPENSE")).toBe(true);
  expect(delegationCovers(row, "2026-12-06", "EXPENSE")).toBe(false);
  expect(
    delegationCovers({ ...row, kinds: ["LEAVE"] }, "2026-12-02", "EXPENSE"),
  ).toBe(false);
  const format = { prefix: "OT", period: "MONTH" as const, digits: 4 };
  expect(documentNumber(format, "2026-12-19", 7)).toBe("OT-202612-0007");
  expect(documentNumber({ ...format, period: "NONE" }, "2026-12-19", 7)).toBe(
    "OT-0007",
  );
});
