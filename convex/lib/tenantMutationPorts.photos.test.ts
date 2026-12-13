import { describe, expect, it, vi } from "vitest";
import type { GenericMutationCtx } from "convex/server";

import type { Id } from "../_generated/dataModel";
import type { DataModel } from "../schema";
import { mutationPorts } from "./tenantMutationPorts";

const orgId = "org_a" as Id<"organizations">;
const ctx = {
  scheduler: { runAfter: vi.fn() },
  runQuery: vi.fn(),
  runMutation: vi.fn(),
} as unknown as GenericMutationCtx<DataModel>;

describe("ctx.photos key guard", () => {
  const photos = mutationPorts(ctx, orgId).photos;
  const foreign = [
    "org/org_b/job-tickets/abc",
    "org/org_a/job-tickets/",
    "org/org_a/other/abc",
    "job-tickets/abc",
    "",
  ];

  it("mints keys inside the organization prefix", () => {
    expect(photos.newKey()).toMatch(/^org\/org_a\/job-tickets\/[0-9a-f-]{36}$/);
  });

  it.each(foreign)("refuses %j for every operation", (key) => {
    expect(() => photos.signUpload(key, "image/jpeg", 1)).toThrow(
      "Photo key outside the organization",
    );
    expect(() => photos.signView(key)).toThrow();
    expect(() => photos.metadata(key)).toThrow();
    expect(() => photos.requestSync(key)).toThrow();
    expect(() => photos.delete(key)).toThrow();
    expect(ctx.runQuery).not.toHaveBeenCalled();
    expect(ctx.runMutation).not.toHaveBeenCalled();
    expect(ctx.scheduler.runAfter).not.toHaveBeenCalled();
  });
});
