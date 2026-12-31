/**
 * The words the customer's LINE group gets. All of them are here, in Thai,
 * and made only from what is on the paper: never a cost, a profit or a note
 * between our own people.
 */
const MONTHS = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
];

/** 5392800 is "53,928.00". */
function baht(satang: number) {
  const whole = String(Math.trunc(satang / 100));
  return `${whole.replace(/\B(?=(\d{3})+$)/g, ",")}.${String(satang % 100).padStart(2, "0")}`;
}

/** 2027-01-31 is "31 มกราคม 2570". */
function thaiDay(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return `${day} ${MONTHS[month! - 1]} ${year! + 543}`;
}

const THANKS = "ขอบคุณที่ให้เราเสนอราคา";

export function quotationLineMessage(paper: {
  readonly number: string;
  readonly versionNo: number;
  readonly customerName: string;
  /** With VAT, as on the paper. */
  readonly totalSatang: number;
  readonly validUntil: string;
}): string {
  const version =
    paper.versionNo > 1 ? ` (ฉบับแก้ไขครั้งที่ ${paper.versionNo - 1})` : "";
  return [
    `เรียน ${paper.customerName}`,
    `ใบเสนอราคา ${paper.number}${version}`,
    `ยอดรวม ${baht(paper.totalSatang)} บาท (รวมภาษีมูลค่าเพิ่มแล้ว)`,
    `ราคานี้ใช้ได้ถึงวันที่ ${thaiDay(paper.validUntil)}`,
    THANKS,
  ].join("\n");
}

/** The same words with the customer's own page, before the last line. */
export const withLink = (text: string, link: string) =>
  text.slice(0, -THANKS.length) +
  ["เปิดดูและตอบรับได้ที่ลิงก์นี้", link, THANKS].join("\n");
