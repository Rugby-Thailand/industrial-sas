/** The paper of our own people, fed with what the customer's link gives. */
import {
  bpsText,
  PaperForPrinter,
  PaperView,
  quantityText,
  satangText,
  type PaperData,
} from "@/features/sales/paper";
import { DEFAULT_TIME_ZONE } from "@/i18n/routing";
import { businessDateIn } from "@/lib/dateFormat";
import type { OpenedPage } from "./server";

export { bpsText, PaperForPrinter, PaperView, quantityText, satangText };

type Line = OpenedPage["paper"]["lines"][number];
export const chosenOf = (line: Line) => line.quantities[line.chosen]!;

/** Quantity × price in whole satang, half up, as the server rounds it. */
function goodsSatang(line: Line) {
  const { units, scale, eachSatang } = chosenOf(line);
  const by = 10n ** BigInt(scale);
  return Number(
    (BigInt(units) * BigInt(eachSatang ?? 0) * 2n + by) / (by * 2n),
  );
}
export const lineOffSatang = (line: Line) => goodsSatang(line) - line.netSatang;
/** What one costs them after the discount of its line. */
export function paysEachSatang(line: Line) {
  const { units, scale, eachSatang } = chosenOf(line);
  return lineOffSatang(line) === 0
    ? (eachSatang ?? 0)
    : Math.round((line.netSatang * 10 ** scale) / units);
}

/** The day of an answer, here in Thailand. */
export const dayOf = (at: number) => businessDateIn(at, DEFAULT_TIME_ZONE);

export function paperOf({ paper, state: { answer } }: OpenedPage): PaperData {
  const { number, versionNo, lines, discount, terms, money } = paper;
  const { date, company, customer, preparedBy, sentBy } = paper;
  return {
    number,
    versionNo,
    lines,
    discount,
    terms,
    names: { date, company, customer, preparedBy, sentBy },
    money: {
      ...money,
      lines: lines.map((line) => ({
        offSatang: lineOffSatang(line),
        netSatang: line.netSatang,
      })),
    },
    accepted:
      answer?.kind === "YES"
        ? { name: answer.name, poNumber: answer.poNumber, on: dayOf(answer.at) }
        : undefined,
  };
}
