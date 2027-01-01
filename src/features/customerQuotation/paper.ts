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
import { paysForOne } from "../../../convex/model/sales/paysEach";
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
  const { eachSatang, ...quantity } = chosenOf(line);
  return paysForOne({
    quantity,
    eachSatang: eachSatang ?? 0,
    discount: line.discount,
    offSatang: lineOffSatang(line),
    netSatang: line.netSatang,
  });
}

/** The day of an answer, here in Thailand. */
export const dayOf = (at: number) => businessDateIn(at, DEFAULT_TIME_ZONE);

export function paperOf({ paper, state: { answer } }: OpenedPage): PaperData {
  const {
    number,
    versionNo,
    sentAt: _sentAt,
    lines,
    discount,
    terms,
    note,
    money,
    files: _files,
    ...names
  } = paper;
  return {
    number,
    versionNo,
    lines,
    discount,
    terms,
    note,
    names,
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
