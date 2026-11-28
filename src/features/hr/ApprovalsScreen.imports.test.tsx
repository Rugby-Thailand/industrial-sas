import { describe, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => new Set<string>());
vi.mock("next/navigation", () => ({
  usePathname: () => "/hr/approvals",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({}),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: () => null,
  usePathname: () => "/hr/approvals",
  useRouter: () => ({}),
}));
vi.mock("./ReviewScreen", () => {
  loaded.add("ReviewScreen");
  return {};
});
vi.mock("./LeaveReviewScreen", () => {
  loaded.add("LeaveReviewScreen");
  return {};
});

describe("Approvals bundle", () => {
  it("loads neither the Review nor the Leave review screen for its date helpers", async () => {
    const approvals = await import("./ApprovalsScreen");
    expect(approvals.HrApprovalsScreen).toBeTypeOf("function");
    expect([...loaded]).toEqual([]);
  });
});
