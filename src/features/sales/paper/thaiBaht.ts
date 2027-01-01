/** An amount in Thai words, as a paper has it under the total. */
const DIGITS = [
  "",
  "หนึ่ง",
  "สอง",
  "สาม",
  "สี่",
  "ห้า",
  "หก",
  "เจ็ด",
  "แปด",
  "เก้า",
];
const PLACES = ["", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน"];
const MILLION = 1_000_000;

/** Below a million. `after` is true when something larger was said before. */
function small(value: number, after: boolean): string {
  const digits = String(value);
  return [...digits]
    .map((text, index) => {
      const digit = Number(text);
      const place = digits.length - 1 - index;
      if (digit === 0) return "";
      if (place === 1 && digit === 1) return "สิบ";
      if (place === 1 && digit === 2) return "ยี่สิบ";
      if (place === 0 && digit === 1 && (digits.length > 1 || after))
        return "เอ็ด";
      return DIGITS[digit]! + PLACES[place]!;
    })
    .join("");
}

function count(value: number): string {
  if (value < MILLION) return small(value, false);
  const rest = value % MILLION;
  return `${count(Math.floor(value / MILLION))}ล้าน${rest ? small(rest, true) : ""}`;
}

/** 5392800 is "ห้าหมื่นสามพันเก้าร้อยยี่สิบแปดบาทถ้วน". */
export function thaiBaht(satang: number): string {
  const baht = Math.floor(satang / 100);
  const rest = satang % 100;
  if (satang === 0) return "ศูนย์บาทถ้วน";
  return `${baht ? `${count(baht)}บาท` : ""}${rest ? `${count(rest)}สตางค์` : "ถ้วน"}`;
}
