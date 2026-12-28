/** A warehouse with paper sheets off: no menu, bar or search offers a scan. */
import { describe, expect, it } from "vitest";

import { MODULE_ENTRY_PERMISSION } from "../../convex/model/home/quickMenu";
import { modulePlaces } from "./moduleNavigation";
import {
  canOpenTarget,
  isSwitchedOff,
  SHEETS_OFF,
  STATIC_DESTINATIONS,
  visibleDesktopNavigation,
} from "./navigation";
import { matchDestinations } from "./search/matchDestinations";

const all = [
  MODULE_ENTRY_PERMISSION.planner,
  ...new Set(STATIC_DESTINATIONS.flatMap((entry) => entry.permissionCodes)),
  "finishedGoods.scanRecords.read",
];
const off = [...all, SHEETS_OFF];

const menu = (granted: readonly string[]) =>
  visibleDesktopNavigation(granted).flatMap((section) => section.items);
const keys = (granted: readonly string[]) =>
  menu(granted).map((item) => item.key);
const found = (granted: readonly string[], query: string) =>
  matchDestinations(query, granted, (entry) => entry.key).map(
    (match) => match.destination.key,
  );

describe("paper sheets switched off", () => {
  it("leaves the menu as it was until it is switched", () => {
    expect(keys(all)).toContain("planner.jobScan");
    expect(canOpenTarget({ key: "planner.jobScan" }, all)).toBe(true);
    expect(isSwitchedOff("planner.jobScan", all)).toBe(false);
    expect(found(all, "สแกนใบงาน")).toContain("planner.jobScan");
  });

  it("takes scanning out of the menu, the phone's bar and search", () => {
    expect(keys(off)).toEqual(
      keys(all).filter((key) => key !== "planner.jobScan"),
    );
    expect(
      modulePlaces("warehouse", menu(off)).map((item) => item.key),
    ).not.toContain("planner.jobScan");
    expect(canOpenTarget({ key: "planner.jobScan" }, off)).toBe(false);
    for (const query of ["สแกนใบงาน", "scan", "ocr", "job ticket"])
      expect(found(off, query)).not.toContain("planner.jobScan");
  });

  it("keeps the old records", () => {
    expect(keys(off)).toContain("planner.jobScanRecords");
    expect(canOpenTarget({ key: "planner.jobScanRecords" }, off)).toBe(true);
    expect(isSwitchedOff("planner.jobScanRecords", off)).toBe(false);
  });
});
