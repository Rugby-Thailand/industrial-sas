import { describe, expect, it } from "vitest";

import { mailtoHref, telHref } from "./contactLinks";

describe("telHref", () => {
  it.each([
    ["081-234-5678", "tel:0812345678"],
    ["02-123-4567 ต่อ 89", "tel:021234567"],
    ["02-123-4567 ext. 89", "tel:021234567"],
    ["PBX 02-123-4567 ext 89", "tel:021234567"],
    ["PBX +66 2 123 4567 ต่อ 89", "tel:+6621234567"],
    ["ติดต่อ 02-123-4567", "tel:021234567"],
    ["Call/text 081-234-5678", "tel:0812345678"],
    ["24h hotline: 02-123-4567", "tel:021234567"],
    ["(02) 123 4567", "tel:021234567"],
    ["+1 (212) 555-1234", "tel:+12125551234"],
    ["+66 81 234 5678", "tel:+66812345678"],
    ["02\u00a0123\u00a04567", "tel:021234567"],
    // Opening hours before or after the number.
    ["02-123-4567 9:00-17:00", "tel:021234567"],
    ["02-123-4567 10:00-17:00", "tel:021234567"],
    ["02-123-4567 8.30-17.30น.", "tel:021234567"],
    ["9:00-17:00 02-123-4567", "tel:021234567"],
    ["02-123-4567 24h", "tel:021234567"],
    ["02-123-4567 (24h)", "tel:021234567"],
    ["02-123-4567 (24 ชม.)", "tel:021234567"],
    ["02-123-4567 (9:00-17:00)", "tel:021234567"],
    // A bracketed or attached extension.
    ["02-123-4567 (89)", "tel:021234567"],
    ["(02) 123-4567 (89)", "tel:021234567"],
    ["02-123-4567x89", "tel:021234567"],
    ["02-123-4567ต่อ 89", "tel:021234567"],
    // Words right after the number do not cut it short.
    ["081 234 5678คุณสมชาย", "tel:0812345678"],
    ["02 123 4567: sales", "tel:021234567"],
    // Two numbers: the first one is dialled.
    ["02-123-4567 081-234-5678", "tel:021234567"],
    ["02 123 4567 081 234 5678", "tel:021234567"],
    ["+66 81 234 5678 02 123 4567", "tel:+66812345678"],
    ["+66 81 234 5678 1800 123 456", "tel:+66812345678"],
    ["123-4567 234-5678", "tel:1234567"],
    ["02-123-4567 (081-234-5678)", "tel:021234567"],
    ["02-123-4567\n89", "tel:021234567"],
    ["02-123-4567\n081-234-5678", "tel:021234567"],
  ])("dials %s as %s", (phone, expected) => {
    expect(telHref(phone)).toBe(expected);
  });

  it.each([
    "",
    "PBX ext. 89",
    "ext. 1234567",
    "x1234567",
    "PBX:ext 1234567",
    "PBX,ต่อ 1234567",
    "PBX-x1234567",
    "ask reception",
    "9:00-17:00",
    "123\n4567",
  ])("does not dial %j", (phone) => {
    expect(telHref(phone)).toBeUndefined();
  });
});

describe("mailtoHref", () => {
  it("keeps a literal @ and encodes each side", () => {
    expect(mailtoHref("sales@example.org")).toBe("mailto:sales@example.org");
    expect(mailtoHref("sales+th@example.org")).toBe(
      "mailto:sales%2Bth@example.org",
    );
  });

  it("trims the address and keeps every domain label", () => {
    expect(mailtoHref("  sales@mail.example.co.th\n")).toBe(
      "mailto:sales@mail.example.co.th",
    );
  });

  it.each([
    "",
    "no-at",
    "@line-id",
    "@line.id",
    "Call @ reception",
    "sales@",
    "sales@localhost",
    "sales@.example.org",
    "sales@example.org.",
    "sales@example..org",
    "sales @example.org",
    "a b@example.org",
    "a@b@example.org",
    "a@example.org, b@example.org",
    "a@example.org,b@example.org",
    "Sales <sales@example.org>",
  ])("does not link %j", (email) => {
    expect(mailtoHref(email)).toBeUndefined();
  });
});
