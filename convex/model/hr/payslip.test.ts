import { selectPayslipSource } from "./payslip";
import { describe, expect, it } from "vitest";
import {
  MAX_LINE_ITEM_LABEL_BYTES,
  MAX_LINE_ITEMS_CSV_BYTES,
  MAX_STAGED_CSV_BYTES,
  stagedSourceBudget,
  utf8Bytes,
  MAX_PDF_BYTES,
  MAX_STAGED_EXCLUSIONS,
  MAX_STAGED_IMPORT_ROWS,
  PAYSLIP_CSV_HEADER,
  PAYSLIP_LINE_ITEMS_HEADER,
  parsePayslipLineItems,
  sameLineItems,
  freshUntil,
  parsePayslipCsv,
  pdfBytes,
  pdfHash,
  satang,
} from "./payslip";
const now = Date.UTC(2026, 9, 12, 3, 0, 0);
const identity = { sid: "session_verified", iat: now / 1000, fva: [0, -1] };
describe("canonical real payslip source validation", () => {
  it("keeps money in exact satang instead of floating point arithmetic", () => {
    expect(satang("0.01")).toBe(1);
    expect(satang("123.1")).toBe(12310);
    expect(satang("0")).toBe(0);
    for (const value of ["-1", "1.234", "1e3", "1,000", " 1", "NaN"]) {
      expect(satang(value)).toBeNull();
    }
  });
  it("reconciles the canonical header, integer amounts and real dates before staging", () => {
    const source = `\uFEFF${PAYSLIP_CSV_HEADER}\r\nE001,2026-10-01,2026-10-31,2026-10-30,30000.00,1000.25,28999.75\r\n`;
    expect(parsePayslipCsv(source)).toEqual({
      errors: [],
      rows: [
        {
          code: "E001",
          from: "2026-10-01",
          to: "2026-10-31",
          paymentDate: "2026-10-30",
          gross: 3000000,
          deductions: 100025,
          net: 2899975,
        },
      ],
    });
  });
  it("rejects mixed header, impossible dates, duplicate mappings and mismatched source totals", () => {
    expect(parsePayslipCsv("employee,gross").errors).toEqual([
      "CSV_HEADER_INVALID",
    ]);
    const line = "E001,2026-10-01,2026-10-31,2026-10-30,3,1,2";
    expect(
      parsePayslipCsv(`${PAYSLIP_CSV_HEADER}\n${line}\n${line}`).errors,
    ).toContain("EMPLOYEE_DUPLICATE:3");
    expect(
      parsePayslipCsv(
        `${PAYSLIP_CSV_HEADER}\n${line.replace("2026-10-30", "2026-02-30")}`,
      ).errors,
    ).toContain("ROW_INVALID:2");
    expect(
      parsePayslipCsv(
        `${PAYSLIP_CSV_HEADER}\n${line.replace(",3,1,2", ",3,1,3")}`,
      ).errors,
    ).toContain("AMOUNT_INVALID:2");
  });
  it("validates private PDF byte limits and hashes the exact supplied bytes", async () => {
    const raw = "%PDF-1.7\nsource employee statement\n%%EOF\n";
    const bytes = pdfBytes(btoa(raw));
    expect(bytes).toEqual(new TextEncoder().encode(raw));
    expect(await pdfHash(bytes!)).toMatch(/^[a-f0-9]{64}$/);
    expect(await pdfHash(bytes!)).not.toBe(
      await pdfHash(new TextEncoder().encode(raw + " ")),
    );
    expect(pdfBytes(btoa("salary spreadsheet"))).toBeNull();
    expect(pdfBytes("!!!!")).toBeNull();
    expect(pdfBytes(btoa("%PDF-" + "x".repeat(MAX_PDF_BYTES)))).toBeNull();
  });
});
describe("signed provider freshness", () => {
  it("uses first-factor fva and token issuance, conservatively accounting for minute quantization", () => {
    expect(freshUntil(identity, 5, now)).toBe(now + 4 * 60000);
    expect(freshUntil({ ...identity, iat: now / 1000 - 60 }, 5, now)).toBe(
      now + 3 * 60000,
    );
    expect(freshUntil({ ...identity, fva: [2, -1] }, 5, now)).toBe(
      now + 2 * 60000,
    );
  });
  it("does not refresh old authentication merely because another token is read", () => {
    expect(
      freshUntil({ ...identity, iat: now / 1000 - 300 }, 5, now),
    ).toBeNull();
    expect(freshUntil({ ...identity, fva: [4, 0] }, 5, now)).toBeNull();
    expect(freshUntil(identity, 5, now + 4 * 60000)).toBeNull();
  });
  it("refuses unsigned/malformed freshness substitutes, future tokens and unsupported minute windows", () => {
    for (const claims of [
      {},
      { ...identity, fva: [-1, 0] },
      { ...identity, fva: [0] },
      { ...identity, fva: [0, "fresh"] },
      { ...identity, iat: now / 1000 + 10 },
      { ...identity, iat: "now" },
      { ...identity, sid: "" },
      { ...identity, verified: true, fva: undefined },
    ])
      expect(freshUntil(claims, 5, now)).toBeNull();
    expect(freshUntil(identity, 1, now)).toBeNull();
    expect(freshUntil(identity, 2, now)).toBe(now + 60000);
  });
});

it("requires explicit per-source-row exclusion reasons and never repairs included invalid amounts", () => {
  const header =
    "employee_code,period_from,period_to,payment_date,gross,deductions,net";
  const good = "E1,2026-10-01,2026-10-31,2026-10-30,100.00,10.00,90.00";
  const bad = "UNKNOWN,2026-10-01,2026-10-31,2026-10-30,,10.00,0.00";
  const csv = `${header}\n${good}\n${bad}`;
  expect(selectPayslipSource(csv).errors).toEqual(["AMOUNT_INVALID:3"]);
  expect(
    selectPayslipSource(csv, [
      { rowNumber: 3, reason: "Payroll source pending correction" },
    ]),
  ).toMatchObject({
    errors: [],
    rows: [{ code: "E1", net: 9000 }],
    exclusions: [
      {
        rowNumber: 3,
        employeeCode: "UNKNOWN",
        reason: "Payroll source pending correction",
      },
    ],
  });
  for (const exclusions of [
    [{ rowNumber: 3, reason: " " }],
    [{ rowNumber: 4, reason: "Missing source" }],
    [
      { rowNumber: 3, reason: "Missing source" },
      { rowNumber: 3, reason: "Duplicate" },
    ],
  ])
    expect(selectPayslipSource(csv, exclusions).errors).toEqual([
      "CSV_EXCLUSIONS_INVALID",
    ]);
  expect(
    selectPayslipSource(csv, [
      { rowNumber: 2, reason: "Not in scope" },
      { rowNumber: 3, reason: "Invalid source" },
    ]).errors,
  ).toEqual(["CSV_ROW_LIMIT"]);
  expect(
    selectPayslipSource(`${header}\n${good}\n${good}`, [
      { rowNumber: 3, reason: "Duplicate payroll record" },
    ]).errors,
  ).toEqual([]);
});

describe("staged import limits and organization line items", () => {
  const row = (code: string, gross: string, deductions: string, net: string) =>
    `${code},2026-10-01,2026-10-31,2026-10-30,${gross},${deductions},${net}`;
  it("accepts a staged source above the original 20-row limit only when asked", () => {
    const csv = [
      PAYSLIP_CSV_HEADER,
      ...Array.from({ length: 150 }, (_, index) =>
        row(`E${index}`, "100.00", "1.00", "99.00"),
      ),
    ].join("\n");
    expect(selectPayslipSource(csv).errors).toEqual(["CSV_ROW_LIMIT"]);
    const staged = selectPayslipSource(
      csv,
      [],
      MAX_STAGED_IMPORT_ROWS,
      MAX_STAGED_EXCLUSIONS,
    );
    expect(staged.errors).toEqual([]);
    expect(staged.rows).toHaveLength(150);
  });
  it("reconciles line items to gross and deductions in exact satang", () => {
    const rows = parsePayslipCsv(
      `${PAYSLIP_CSV_HEADER}\n${row("E1", "30000.10", "1000.25", "28999.85")}\n${row("E2", "10.00", "0.00", "10.00")}`,
    ).rows;
    const lines = [
      PAYSLIP_LINE_ITEMS_HEADER,
      "E1,earning,เงินเดือน,29000.00",
      "E1,earning,Allowance X,1000.10",
      "E1,deduction,Org deduction,1000.25",
    ].join("\n");
    const parsed = parsePayslipLineItems(lines, rows);
    expect(parsed.errors).toEqual([]);
    expect(parsed.items.get("E1")).toEqual([
      { kind: "EARNING", label: "เงินเดือน", amount: 2900000 },
      { kind: "EARNING", label: "Allowance X", amount: 100010 },
      { kind: "DEDUCTION", label: "Org deduction", amount: 100025 },
    ]);
    // Rows without lines keep totals only.
    expect(parsed.items.has("E2")).toBe(false);
    expect(
      parsePayslipLineItems(lines.replace("1000.10", "1000.11"), rows).errors,
    ).toEqual(["LINE_ITEMS_TOTAL_MISMATCH:E1"]);
  });
  it("refuses malformed lines, unknown employees and quoted labels", () => {
    const rows = parsePayslipCsv(
      `${PAYSLIP_CSV_HEADER}\n${row("E1", "1.00", "0.00", "1.00")}`,
    ).rows;
    const check = (line: string, excluded: string[] = []) =>
      parsePayslipLineItems(
        `${PAYSLIP_LINE_ITEMS_HEADER}\nE1,earning,Pay,1.00\n${line}`,
        rows,
        new Set(excluded),
      ).errors;
    expect(check("E1,bonus,Pay,0.00")).toEqual(["LINE_ITEM_INVALID:3"]);
    expect(check('E1,earning,"Pay",0.00')).toEqual(["LINE_ITEM_INVALID:3"]);
    expect(check("E1,earning,Pay,-1")).toEqual(["LINE_ITEM_INVALID:3"]);
    expect(check("E1,earning,Pay,1.00,extra")).toEqual(["LINE_ITEM_INVALID:3"]);
    expect(check("E9,earning,Pay,1.00")).toEqual([
      "LINE_ITEM_EMPLOYEE_UNKNOWN:3",
    ]);
    // Lines of an explicitly excluded source row are ignored, not an error.
    expect(check("E9,earning,Pay,1.00", ["E9"])).toEqual([]);
    expect(parsePayslipLineItems("employee,amount", rows).errors).toEqual([
      "LINE_ITEMS_HEADER_INVALID",
    ]);
    expect(
      sameLineItems(
        [{ kind: "EARNING", label: "Pay", amount: 1 }],
        [{ kind: "EARNING", label: "Pay", amount: 1 }],
      ),
    ).toBe(true);
    expect(sameLineItems(undefined, [])).toBe(true);
  });
});

describe("stored UTF-8 budgets for staged sources", () => {
  it("bounds labels and sources in bytes, not JavaScript characters", () => {
    const rows = parsePayslipCsv(
      `${PAYSLIP_CSV_HEADER}\nE1,2026-10-01,2026-10-31,2026-10-30,1.00,0.00,1.00`,
    ).rows;
    const thai80 = "ก".repeat(80);
    // 80 Thai characters are 240 bytes: exactly at the label limit.
    expect(utf8Bytes(thai80)).toBe(MAX_LINE_ITEM_LABEL_BYTES);
    expect(
      parsePayslipLineItems(
        `${PAYSLIP_LINE_ITEMS_HEADER}\nE1,earning,${thai80},1.00`,
        rows,
      ).errors,
    ).toEqual([]);
    expect(
      parsePayslipLineItems(
        `${PAYSLIP_LINE_ITEMS_HEADER}\nE1,earning,${"ก".repeat(79)}éé,1.00`,
        rows,
      ).errors,
    ).toEqual(["LINE_ITEM_INVALID:2"]);
    // 200,000 Thai characters pass a 500,000-character check but are 600 KB.
    const lineItemsCsv = "ก".repeat(200_000);
    expect(lineItemsCsv.length).toBeLessThan(500_000);
    expect(
      stagedSourceBudget({ sourceName: "s", csv: "x", lineItemsCsv }),
    ).toBe("PAYSLIP_SOURCE_TOO_LARGE");
    expect(
      stagedSourceBudget({
        sourceName: "s",
        csv: "x".repeat(MAX_STAGED_CSV_BYTES),
        lineItemsCsv: "x".repeat(MAX_LINE_ITEMS_CSV_BYTES),
      }),
    ).toBeNull();
    expect(
      stagedSourceBudget({
        sourceName: "s",
        csv: "x".repeat(MAX_STAGED_CSV_BYTES),
        lineItemsCsv: "x".repeat(MAX_LINE_ITEMS_CSV_BYTES),
        exclusions: Array.from({ length: 100 }, (_, rowNumber) => ({
          rowNumber,
          reason: "ก".repeat(500),
        })),
      }),
    ).toBe("PAYSLIP_SOURCE_TOO_LARGE");
  });
});
