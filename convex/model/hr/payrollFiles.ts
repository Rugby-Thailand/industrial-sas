/**
 * Payroll CSV datasets: UTF-8 with a byte-order mark, RFC 4180 quoting and
 * CRLF records. They carry the figures a bank, the Social Security Office or
 * the Revenue Department asks for, but are NOT those bodies' file formats.
 */
import { formulaSafe } from "./csv";
import { bahtText } from "./money";

const PAYROLL_FILES = {
  BANK: [
    "run_number",
    "pay_date",
    "employee_code",
    "bank_name",
    "bank_branch_code",
    "account_number",
    "account_name",
    "amount",
  ],
  REGISTER: [
    "run_number",
    "pay_month",
    "employee_code",
    "employee_name",
    "department",
    "salary",
    "overtime",
    "items",
    "one_offs",
    "gross",
    "unpaid_time",
    "social_security",
    "withholding_tax",
    "provident_fund",
    "other_deductions",
    "total_deductions",
    "net",
    "employer_social_security",
    "employer_provident_fund",
    "payment_status",
  ],
  SSO: [
    "wage_month",
    "employee_code",
    "national_id",
    "title",
    "first_name",
    "last_name",
    "wage",
    "employee_contribution",
    "employer_contribution",
  ],
  PVD: [
    "pay_month",
    "employee_code",
    "member_number",
    "first_name",
    "last_name",
    "employee_contribution",
    "employer_contribution",
  ],
  PND1: [
    "payment_month",
    "employee_code",
    "national_id",
    "title",
    "first_name",
    "last_name",
    "payment_date",
    "income",
    "tax_withheld",
  ],
  PND1KOR: [
    "tax_year",
    "employee_code",
    "national_id",
    "title",
    "first_name",
    "last_name",
    "address",
    "income",
    "tax_withheld",
  ],
  TAWI50: [
    "tax_year",
    "employee_code",
    "national_id",
    "title",
    "first_name",
    "last_name",
    "address",
    "income",
    "tax_withheld",
    "social_security",
    "provident_fund",
    "issue_by",
  ],
} as const;
export type PayrollFile = keyof typeof PAYROLL_FILES;

type Cell = string | { readonly satang: number };

const cell = (value: Cell) => {
  if (typeof value !== "string") return bahtText(value.satang);
  const text = formulaSafe(value);
  return /[",\r\n]/.test(text) || text !== text.trim()
    ? `"${text.replaceAll('"', '""')}"`
    : text;
};

/** One part of a file; only the first carries the mark and the header. */
export function payrollCsv(
  file: PayrollFile,
  rows: readonly (readonly Cell[])[],
  first: boolean,
): string {
  const lines = rows.map((row) => {
    if (row.length !== PAYROLL_FILES[file].length)
      throw new Error(`Wrong column count for ${file}`);
    return row.map(cell).join(",");
  });
  const all = first ? [PAYROLL_FILES[file].join(","), ...lines] : lines;
  return `${first ? "\uFEFF" : ""}${all.map((line) => `${line}\r\n`).join("")}`;
}

/**
 * Last day to hand over a 50 Tawi certificate: 15 February after the tax
 * year, or one month after the employee stopped working within it.
 */
export function certificateDue(taxYear: string, lastDay?: string): string {
  const yearEnd = `${Number(taxYear) + 1}-02-15`;
  if (lastDay?.slice(0, 4) !== taxYear) return yearEnd;
  const month = Number(lastDay.slice(5, 7)) + 1;
  const due = new Date(Date.UTC(Number(taxYear), month, 0));
  due.setUTCDate(Math.min(due.getUTCDate(), Number(lastDay.slice(8))));
  const date = due.toISOString().slice(0, 10);
  return date < yearEnd ? date : yearEnd;
}
