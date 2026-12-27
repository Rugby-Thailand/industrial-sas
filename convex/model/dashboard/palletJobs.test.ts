import { expect, it } from "vitest";
import { DUE_STEPS, isAtLeast, leavesPalletJobsOut } from "./palletJobs";

it("says which figures are at least from the first step a read did not finish", () => {
  const atLeast = (cut: Parameters<typeof isAtLeast>[1]) =>
    DUE_STEPS.filter((step) => isAtLeast(step, cut));
  expect(atLeast(null)).toEqual([]);
  expect(atLeast("later")).toEqual(["later"]);
  expect(atLeast("soon")).toEqual(["soon", "later"]);
  expect(atLeast("late")).toEqual(["late", "soon", "later"]);
});

it("leaves them out of every building and of every storage type but Pallet", () => {
  expect(leavesPalletJobsOut({})).toBe(false);
  expect(leavesPalletJobsOut({ buildingIds: [], storageFormats: [] })).toBe(
    false,
  );
  expect(leavesPalletJobsOut({ storageFormats: ["PALLET"] })).toBe(false);
  expect(leavesPalletJobsOut({ storageFormats: ["BOX", "PALLET"] })).toBe(
    false,
  );
  expect(leavesPalletJobsOut({ storageFormats: ["BOX", "OTHER"] })).toBe(true);
  expect(leavesPalletJobsOut({ buildingIds: ["a"] })).toBe(true);
  expect(
    leavesPalletJobsOut({ buildingIds: ["a"], storageFormats: ["PALLET"] }),
  ).toBe(true);
});
