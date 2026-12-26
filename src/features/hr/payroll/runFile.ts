import type { RefValue } from "@/lib/convex/clientRef";
import { payrollRefs } from "@/lib/convex/payrollApi";

import { PayslipAccessError } from "../payslipClient";
import type { FreshClient } from "../useFreshAccess";
import type { PayRun } from "./payRun";

type Part = Extract<
  RefValue<typeof payrollRefs.downloadFile>,
  { written: true }
>;
export type PayFile =
  "BANK" | "REGISTER" | "SSO" | "PND1" | "PVD" | "PND1KOR" | "TAWI50";
/** Files of a whole tax year, over every approved run in it. */
export const YEAR_FILES = ["PND1KOR", "TAWI50"] as const;
/** Parts of a file; the server answers a hundred people or more in one. */
const MAX_PARTS = 60;

export interface WholeFile {
  readonly fileName: string;
  readonly csv: string;
  readonly people: number;
  /** Who is missing from it, or listed with a gap. No amount. */
  readonly leftOut: readonly { readonly name: string; readonly why: string }[];
}

/**
 * What the server calls the period of each file. Tax follows the day the
 * money is paid; social security and the fund follow the month worked for.
 */
export function filePeriod(
  file: PayFile,
  run: Pick<PayRun, "_id" | "payMonth" | "payDate">,
): string {
  switch (file) {
    case "BANK":
    case "REGISTER":
      return run._id;
    case "PND1":
      return run.payDate.slice(0, 7);
    case "PND1KOR":
    case "TAWI50":
      return run.payDate.slice(0, 4);
    default:
      return run.payMonth;
  }
}

/**
 * Every part of a file as one. A file of one run must hold everybody of the
 * run, or name them as left out, and their pay must add up to its total;
 * otherwise nothing is saved.
 */
export const readFile =
  (
    file: PayFile,
    run: Pick<PayRun, "_id" | "payMonth" | "payDate">,
    /** The bank file the reader was told about, and wants another beside. */
    afterFileId?: string,
  ) =>
  async ({ ask }: FreshClient): Promise<WholeFile> => {
    const period = filePeriod(file, run);
    const leftOut: Part["leftOut"][number][] = [];
    let csv = "";
    let people = 0;
    let net = 0;
    let expected: Part["runTotals"];
    let cursor: string | null = null;
    for (let part = 0; part < MAX_PARTS; part += 1) {
      const answer: Part = await ask(payrollRefs.downloadFile, {
        file,
        period,
        ...(cursor === null
          ? afterFileId === undefined
            ? {}
            : { afterFileId }
          : { cursor }),
      });
      csv += answer.csv;
      people += answer.totals.rows ?? 0;
      net += answer.totals.net ?? 0;
      leftOut.push(...answer.leftOut);
      expected = answer.runTotals;
      cursor = answer.nextCursor;
      if (cursor === null) break;
    }
    const whole =
      cursor === null &&
      (expected === undefined ||
        (people + leftOut.length === expected.employees &&
          leftOut.reduce((sum, one) => sum + one.net, net) === expected.net));
    if (!whole) throw new PayslipAccessError("PAYROLL_FILE_INCOMPLETE");
    return {
      fileName: `payroll-${file.toLowerCase()}-${period === run._id ? run.payMonth : period}.csv`,
      csv,
      people,
      leftOut: leftOut
        .filter((one) => one.reason !== "ALREADY_PAID")
        .map((one) => ({ name: one.employeeName, why: one.reason })),
    };
  };
