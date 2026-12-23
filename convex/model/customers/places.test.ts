import { describe, expect, it } from "vitest";

import {
  contactRoleOf,
  dayRuns,
  receivingState,
  validateContact,
  validateSite,
} from "./places";

const HOURS = [
  { days: [1, 2, 3, 4, 5], from: "13:00", to: "16:30" },
  { days: [1, 2, 3, 4, 5], from: "08:00", to: "11:00" },
];

describe("receiving hours", () => {
  it.each([
    ["before opening", 1, "07:59", { kind: "OPENS", at: "08:00" }],
    ["in the morning", 1, "08:00", { kind: "OPEN", until: "11:00" }],
    ["at the lunch break", 1, "11:00", { kind: "OPENS", at: "13:00" }],
    ["after the last range", 1, "16:30", { kind: "CLOSED" }],
    ["on a day without hours", 7, "10:00", { kind: "CLOSED" }],
  ])("says what the gate does %s", (_, day, time, state) => {
    expect(receivingState(HOURS, day, time)).toEqual(state);
  });

  it("says nothing when no hours are known", () => {
    expect(receivingState(undefined, 1, "10:00")).toBeNull();
    expect(receivingState([], 1, "10:00")).toBeNull();
  });

  it("joins consecutive days", () => {
    expect(dayRuns([5, 1, 2, 3, 7])).toEqual([
      [1, 3],
      [5, 5],
      [7, 7],
    ]);
  });
});

describe("validating a site", () => {
  it("keeps only stated fields and sorts the days", () => {
    expect(
      validateSite({
        label: " Plant 2 ",
        line: "",
        receivingHours: [{ days: [3, 1, 3], from: "08:00", to: "12:00" }],
      }),
    ).toEqual({
      ok: true,
      value: {
        label: "Plant 2",
        receivingHours: [{ days: [1, 3], from: "08:00", to: "12:00" }],
      },
    });
  });

  it.each([
    ["label", { province: "Rayong" }],
    ["mapUrl", { label: "A", mapUrl: "javascript:alert(1)" }],
    ["mapUrl", { label: "A", mapUrl: "http://maps.example" }],
    [
      "receivingHours",
      {
        label: "A",
        receivingHours: [{ days: [1], from: "12:00", to: "8:00" }],
      },
    ],
    [
      "receivingHours",
      { label: "A", receivingHours: [{ days: [], from: "08:00", to: "9:00" }] },
    ],
    ["bookAheadHours", { label: "A", bookAheadHours: 0 }],
  ])("names %s when it is refused", (field, input) => {
    expect(validateSite(input)).toEqual({
      ok: false,
      error: { code: "FIELD_INVALID", field },
    });
  });
});

describe("contacts", () => {
  it("needs a name, a phone or an email", () => {
    expect(validateContact({ role: "QA", phone: "02 111 2222" }).ok).toBe(true);
    expect(validateContact({ role: "QA", position: "Manager" })).toEqual({
      ok: false,
      error: { code: "FIELD_INVALID", field: "name" },
    });
    expect(validateContact({ role: "QA", email: "not an email" })).toEqual({
      ok: false,
      error: { code: "FIELD_INVALID", field: "email" },
    });
  });

  it("reads a role from an old free-text title", () => {
    expect(contactRoleOf("หัวหน้าคลังสินค้า")).toBe("RECEIVING");
    expect(contactRoleOf("Purchasing officer")).toBe("PURCHASING");
    expect(contactRoleOf("คุณภาพ")).toBe("QA");
    expect(contactRoleOf("Owner")).toBe("OTHER");
    expect(contactRoleOf(undefined)).toBe("OTHER");
  });
});
