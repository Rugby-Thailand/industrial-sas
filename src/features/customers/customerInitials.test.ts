import { describe, expect, it } from "vitest";
import { customerInitials } from "./CustomerAvatar";

describe("customerInitials", () => {
  it.each([
    ["Bluebay Supermarkets", "BS"],
    ["CP Retail Distribution Centre (Wang Noi)", "CR"],
    ["Ocean Breeze Seafood Co., Ltd.", "OB"],
    ["Thai Union Frozen Products PCL", "TU"],
    ["7 Days Mart", "7D"],
    ["J&T Bakery House", "JB"],
    ["Makro", "M"],
  ])("uses the first two words of %s", (name, initials) => {
    expect(customerInitials(name)).toBe(initials);
  });

  it.each([
    ["บริษัท ศรีสยามฟู้ดซัพพลาย จำกัด", "ศ"],
    ["บริษัท อุตสาหกรรมบรรจุภัณฑ์ไทย (1999) จำกัด (มหาชน)", "อ"],
    ["ห้างหุ้นส่วนจำกัด เจริญพาณิชย์ 2019", "จ"],
    ["บจก. นครปฐมฟาร์มสด", "น"],
    ["ร้านป้าแดงก๋วยเตี๋ยวเรือ", "ป"],
    ["สยามบรรจุภัณฑ์", "ส"],
  ])("skips the legal form in %s", (name, initials) => {
    expect(customerInitials(name)).toBe(initials);
  });

  it("keeps a name that is only a legal form", () => {
    expect(customerInitials("บริษัท")).toBe("บ");
  });
});
