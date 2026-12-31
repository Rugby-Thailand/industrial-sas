import { describe, expect, it } from "vitest";

import { quotationLineMessage, withLink } from "./lineMessage";

const PAPER = {
  number: "QT-0412",
  versionNo: 1,
  customerName: "บริษัท ระยอง ไวริ่ง ซิสเต็มส์ จำกัด",
  totalSatang: 5_392_805,
  validUntil: "2027-01-31",
};

describe("the words for the customer's LINE group", () => {
  it("says the number, the customer, the total and the last day", () => {
    expect(quotationLineMessage(PAPER)).toBe(
      [
        "เรียน บริษัท ระยอง ไวริ่ง ซิสเต็มส์ จำกัด",
        "ใบเสนอราคา QT-0412",
        "ยอดรวม 53,928.05 บาท (รวมภาษีมูลค่าเพิ่มแล้ว)",
        "ราคานี้ใช้ได้ถึงวันที่ 31 มกราคม 2570",
        "ขอบคุณที่ให้เราเสนอราคา",
      ].join("\n"),
    );
  });

  it("adds the link when there is one, and names a later version", () => {
    const link = "https://app.example.com/quotation#7KX4M2PD";
    const plain = quotationLineMessage({
      ...PAPER,
      versionNo: 3,
      totalSatang: 123_456_789_00,
    });
    const text = withLink(plain, link);
    expect(text).toContain("ใบเสนอราคา QT-0412 (ฉบับแก้ไขครั้งที่ 2)");
    expect(text).toContain("ยอดรวม 123,456,789.00 บาท");
    expect(text.split("\n").slice(-3)).toEqual([
      "เปิดดูและตอบรับได้ที่ลิงก์นี้",
      link,
      "ขอบคุณที่ให้เราเสนอราคา",
    ]);
    expect(text.replace(`เปิดดูและตอบรับได้ที่ลิงก์นี้\n${link}\n`, "")).toBe(
      plain,
    );
  });
});
