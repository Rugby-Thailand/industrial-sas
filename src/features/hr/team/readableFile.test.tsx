import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

import { csvRecords } from "../../../../convex/model/hr/employeeCsv";
import { LEAVE_TYPES } from "../../../../convex/model/hr/policy";
import { TIME_CSV_COLUMNS } from "../../../../convex/model/hr/timeCsv";
import { TIME_CHIPS } from "../../../../convex/model/hr/timeStatus";
import { readableFile, type CodeKind } from "./readableFile";
import { FILE_KINDS } from "./timeFile";
import { useFileWords } from "./useFileWords";

const CODES: Readonly<Record<CodeKind, readonly string[]>> = {
  status: TIME_CHIPS,
  dayOff: ["HOLIDAY", "UNSCHEDULED", "NO_SCHEDULE", "OFF"],
  requestStatus: ["PENDING", "APPROVED", "CANCELLATION_REQUESTED"],
  source: ["REQUEST", "AUTOMATIC"],
  rateClass: ["WORKDAY_OT", "HOLIDAY_WORK", "HOLIDAY_OT"],
  leaveType: LEAVE_TYPES,
  yesNo: ["yes", "no"],
};

function Words({ csv }: { readonly csv: string }) {
  const words = useFileWords();
  const all = [
    ...FILE_KINDS.flatMap((kind) =>
      TIME_CSV_COLUMNS[kind].map((code) => [code, words.column(code)]),
    ),
    ...Object.entries(CODES).flatMap(([kind, codes]) =>
      codes.map((code) => [code, words.value(kind as CodeKind, code)]),
    ),
  ];
  return (
    <>
      <p data-testid="codes">
        {all.flatMap(([code, word]) => (code === word ? [code] : [])).join()}
      </p>
      <pre>{JSON.stringify(csvRecords(readableFile(csv, words)))}</pre>
    </>
  );
}
const read = (csv: string, locale: "en" | "th"): string[][] => {
  renderWithIntl(<Words csv={csv} />, { locale, hrWorkflow: "team" });
  expect(screen.getByTestId("codes")).toBeEmptyDOMElement();
  return JSON.parse(document.querySelector("pre")!.textContent) as string[][];
};

const CSV = [
  "\uFEFFsite_code,department,employee_code,employee_name,date,weekday,worked,status",
  '01,"ช่าง, กะ 1",00123,"สมชาย ""ชาย"" จ.",2026-12-21,1,7:50,LATE EARLY_LEAVE',
  "HQ,3-1,TG001,'=2+2,2026-12-22,2,0:00,SOMETHING_NEW",
  "",
].join("\r\n");

describe("a time file for people", () => {
  it("has a word for every column and code in Thai, and keeps text as text", () => {
    expect(read(CSV, "th")).toEqual([
      [
        "สถานที่ทำงาน",
        "แผนก",
        "รหัสพนักงาน",
        "ชื่อ",
        "วันที่",
        "วัน",
        "ทำงาน (ชม.:นาที)",
        "สถานะ",
      ],
      [
        '="01"',
        '="ช่าง, กะ 1"',
        '="00123"',
        'สมชาย "ชาย" จ.',
        "2026-12-21",
        "จันทร์",
        "7:50",
        "สาย, ออกก่อน",
      ],
      [
        '="HQ"',
        '="3-1"',
        '="TG001"',
        `="'=2+2"`,
        "2026-12-22",
        "อังคาร",
        "0:00",
        "SOMETHING_NEW",
      ],
    ]);
  });

  it("has them in English too", () => {
    const [columns, row] = read(CSV, "en");
    expect(columns!.slice(2, 4)).toEqual(["Employee code", "Name"]);
    expect(row!.slice(5)).toEqual(["Mon", "7:50", "Late, Left early"]);
  });

  it.each(["MAR-1", "DEC01", "1E5", "1-2", "TRUE", "ABC"])(
    "keeps the code %s as it is, whatever a spreadsheet makes of it",
    (code) => {
      const [, row] = read(
        `site_code,employee_code,employee_name\r\n${code},${code},Som\r\n`,
        "en",
      );
      expect(row).toEqual([`="${code}"`, `="${code}"`, "Som"]);
    },
  );

  it("never makes a formula of a code that starts like one", () => {
    const [, row] = read("employee_code\r\n'=2+2\r\n", "en");
    expect(row).toEqual([`="'=2+2"`]);
  });

  it("never lets a value out of its quotes", () => {
    const [, row] = read(
      'employee_name\r\n"1""&HYPERLINK(""x"")&"""\r\n',
      "en",
    );
    expect(row).toEqual(['="1""&HYPERLINK(""x"")&"""']);
  });
});
