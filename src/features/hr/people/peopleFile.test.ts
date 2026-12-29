import { describe, expect, it } from "vitest";

import { decodeTable, readTable } from "@/lib/tableFile";
import {
  csvRecords,
  parseEmployeeCsv,
} from "../../../../convex/model/hr/employeeCsv";
import {
  partsOf,
  readPeopleFile,
  readPersonDate,
  type PeopleFile,
} from "./peopleFile";
import { peopleListText, templateText } from "./peopleList";
import { COLUMN_WORDS, columnOf, templateColumns } from "./peopleWords";

const SITES = [{ code: "HQ", name: "Head office" }];
const read = (text: string, encoding: "utf-8" | "windows-874" = "utf-8") =>
  readPeopleFile(text, encoding, SITES);
function good(text: string, encoding?: "windows-874"): PeopleFile {
  const file = read(text, encoding);
  if ("code" in file) throw new Error(file.code);
  return file;
}
/** Thai letters as Excel on a Thai Windows writes them. */
const windows874 = (text: string) =>
  Uint8Array.from(text, (letter) => {
    const code = letter.charCodeAt(0);
    return code >= 0x0e01 ? code - 0x0e00 + 0xa0 : code;
  });

const THAI = "รหัสพนักงาน,ชื่อที่แสดง,สถานที่ทำงาน,วันเริ่มงาน";

describe("the letters of a file", () => {
  it.each([
    [
      "UTF-8 with its mark",
      new TextEncoder().encode(`\uFEFF${THAI}\nA1,สมชาย,HQ,31/12/2569`),
    ],
    [
      "UTF-8 without it",
      new TextEncoder().encode(`${THAI}\nA1,สมชาย,HQ,31/12/2569`),
    ],
    ["Thai Windows", windows874(`${THAI}\r\nA1,สมชาย,HQ,31/12/2569\r\n`)],
  ])("are read from %s", (_, bytes) => {
    expect(good(decodeTable(bytes)).people).toEqual([
      {
        row: 2,
        code: "A1",
        name: "สมชาย",
        cells: {
          employee_code: "A1",
          display_name: "สมชาย",
          site_code: "HQ",
          start_date: "2026-12-31",
        },
      },
    ]);
  });

  it("says that an older file was converted, with a name to check", async () => {
    const table = await readTable(
      new File([windows874(`${THAI}\nA1,สมชาย,HQ,2026-01-05`)], "a.csv"),
    );
    if ("problem" in table) throw new Error(table.problem);
    expect(table.encoding).toBe("windows-874");
    expect(good(table.text, "windows-874").changes).toEqual([
      { kind: "letters", count: 1, from: "", to: "สมชาย" },
    ]);
  });

  it.each([
    ["employee_code,display_name\nA1,Som\nA2,?????? ???"],
    ["employee_code,display_name\nA1,Som\nA2,______ ____"],
  ])("are not made up when they were lost: %s", (text) => {
    expect(good(text).problems).toEqual([
      { row: 3, code: "LETTERS_LOST", column: "display_name" },
    ]);
  });

  it("are missed in the names of the columns", () => {
    expect(read("????,????\nA1,x")).toEqual({ code: "LOST_LETTERS" });
  });

  it("are not looked for in a column that is not read", () => {
    const file = good("code,name,Remark\nA1,Som,call back???");
    expect(file.problems).toEqual([]);
    expect(file.ignored).toEqual(["Remark"]);
  });
});

describe("the shape of a file", () => {
  it.each([
    [",", "\n"],
    [";", "\r\n"],
    ["\t", "\r"],
  ])("may have %j between cells and %j between rows", (separator, end) => {
    const text = [
      ["Employee code", "Display name", "Department"],
      ["A1", `"Som${separator}Chai"`, "Packing"],
    ]
      .map((row) => row.join(separator))
      .join(end);
    expect(good(text).people[0]).toMatchObject({
      name: `Som${separator}Chai`,
      cells: { department: "Packing" },
    });
  });

  it("reads the columns of either language and the server's own", () => {
    for (const [column, { en, th }] of Object.entries(COLUMN_WORDS))
      for (const name of [column, en, th, ` ${en.toUpperCase()} *`])
        expect(columnOf(name)).toBe(column);
  });

  it("tells which columns it does not read, and leaves empty ones out", () => {
    const file = good("code,name,Salary,phone,,\nA1,Som,900,,,\n");
    expect(file.ignored).toEqual(["Salary"]);
    // An empty personal column must not ask for the right to change it.
    expect(file.columns).toEqual(["employee_code", "display_name"]);
  });

  it("keeps the row numbers of the spreadsheet across empty rows", () => {
    const file = good(
      "code,name\nA1,One\n,\n\nA2,Two\nA1,Again\nA3,x,y\n,Nobody",
    );
    expect(file.people.map(({ row }) => row)).toEqual([2, 5]);
    expect(file.problems).toMatchObject([
      { row: 6, code: "CSV_CODE_TWICE", value: "A1" },
      { row: 7, code: "TOO_MANY_CELLS" },
      { row: 8, code: "VALUE_REQUIRED", column: "employee_code" },
    ]);
  });

  it.each([
    ["name\nSom", { code: "NO_CODE_COLUMN" }],
    [
      "code,รหัสพนักงาน\nA1,A1",
      { code: "TWO_COLUMNS", column: "employee_code" },
    ],
    ['code,name\nA1,"Som', { code: "OPEN_QUOTE" }],
    ["code,name\n", { code: "NOBODY" }],
    [`code\n${"A\n".repeat(2001)}`, { code: "TOO_MANY", count: 2001 }],
  ])("is refused as a whole: %#", (text, problem) => {
    expect(read(text)).toEqual(problem);
  });
});

describe("dates", () => {
  it.each([
    ["31/12/2569", "2026-12-31"],
    ["31/12/2026", "2026-12-31"],
    ["5.1.2569", "2026-01-05"],
    ["2569-01-05", "2026-01-05"],
    ["2026-01-05", "2026-01-05"],
    ["29/2/2567", "2024-02-29"],
    ["31/12/2569 0:00", "2026-12-31"],
    ["๕/๑/๒๕๖๙", "2026-01-05"],
    ["31 ธ.ค. 2569", "2026-12-31"],
    ["31 ธันวาคม 2569", "2026-12-31"],
    ["5-Sep-2026", "2026-09-05"],
  ])("%s is %s", (text, date) => {
    expect(readPersonDate(text)).toEqual({ date });
  });

  it.each([
    // A year of two digits is 2526 or 1983, 2569 or 1969.
    ["31/12/69", "DATE_SHORT_YEAR"],
    ["5-Jan-26", "DATE_SHORT_YEAR"],
    ["12/31/2026", "DATE_MONTH_FIRST"],
    ["46387", "DATE_NUMBER"],
    ["30/2/2569", "DATE_UNREAD"],
    ["31/12/2300", "DATE_UNREAD"],
    ["soon", "DATE_UNREAD"],
  ])("%s is not guessed", (text, code) => {
    expect(readPersonDate(text)).toEqual({ code });
  });

  it("shows the example that tells the day from the month", () => {
    const file = good(
      "code,start_date\nA1,31/12/2569\nA2,3/4/2569\nA3,2026-01-05\nA4,1/2/2569",
    );
    expect(file.changes).toEqual([
      { kind: "dates", count: 3, from: "3/4/2569", to: "2026-04-03" },
    ]);
  });
});

describe("numbers that Excel changed", () => {
  it("puts back the first zero where only one number is possible", () => {
    const file = good(
      "code,phone,emergency_phone,national_id,branch_no\nA1,812345678,21234567,012345678901,1",
    );
    expect(file.people[0]!.cells).toMatchObject({
      phone: "0812345678",
      emergency_phone: "021234567",
      // Its check digit does not agree, so it stays for the check to refuse.
      national_id: "012345678901",
      branch_no: "00001",
    });
    expect(file.changes).toEqual([
      { kind: "phones", count: 2, from: "812345678", to: "0812345678" },
      { kind: "branches", count: 1, from: "1", to: "00001" },
    ]);
  });

  it("puts back the zero of an ID number whose check digit agrees", () => {
    const file = good("code,national_id\nA1,105536000011");
    expect(file.people[0]!.cells.national_id).toBe("0105536000011");
    expect(file.changes).toMatchObject([{ kind: "ids", count: 1 }]);
  });

  it("refuses a number that lost its end", () => {
    expect(
      good("code,national_id,phone\nA1,1.10E+12,8.12E+08").problems,
    ).toEqual([
      {
        row: 2,
        code: "NUMBER_SHORTENED",
        column: "national_id",
        value: "1.10E+12",
      },
      { row: 2, code: "NUMBER_SHORTENED", column: "phone", value: "8.12E+08" },
    ]);
  });

  it("takes a code with an E in it as it is", () => {
    const file = good("code,name\n1E001,Som\n2e10,Lek\n8.1E+08,Nid");
    expect(file.people.map(({ code }) => code)).toEqual(["1E001", "2E10"]);
    expect(file.problems).toMatchObject([
      { row: 4, code: "NUMBER_SHORTENED", value: "8.1E+08" },
    ]);
  });

  it("warns about codes that may have begun with zeros", () => {
    expect(good("code\n1\n12\n120").bareCodes).toEqual(["1", "12", "120"]);
    expect(good("code\n1001\n1002").bareCodes).toEqual([]);
    expect(good("code\n0012\n120").bareCodes).toEqual([]);
  });
});

describe("the files the page gives", () => {
  const known = { site: "HQ", today: "2026-12-29" };
  it.each(["en", "th"] as const)(
    "never saves the example of the empty file (%s)",
    (locale) => {
      const text = templateText(locale, true, known);
      expect(csvRecords(text)![0]).toHaveLength(templateColumns(true).length);
      expect(read(text)).toEqual({ code: "NOBODY" });
      const file = good(`${text}\r\nA1,Som`);
      expect(file).toMatchObject({ example: true, ignored: [] });
      expect(file.people.map(({ code }) => code)).toEqual(["A1"]);
    },
  );

  it("writes the list in words and reads it back as it was", () => {
    const server =
      "\uFEFFemployee_code,display_name,site_code,start_date,employment_type,status,gender,national_id,phone\r\n" +
      "E1,'=Som,HQ,2026-01-05,PERMANENT,ACTIVE,FEMALE,1101700230708,'+66812345678\r\n";
    const text = peopleListText(server, "th");
    expect(text).toContain("พนักงานประจำ");
    // Excel would shorten the bare number to 1.1017E+12.
    expect(text).toContain("1-1017-00230-70-8");
    const file = good(text);
    expect(file.problems).toEqual([]);
    expect(file.changes).toEqual([]);
    expect(file.people[0]!.cells).toEqual({
      employee_code: "E1",
      display_name: "=Som",
      site_code: "HQ",
      start_date: "2026-01-05",
      employment_type: "PERMANENT",
      gender: "FEMALE",
      national_id: "1-1017-00230-70-8",
      phone: "+66812345678",
    });
  });
});

it("sends a large file in parts the server takes, each with its people", () => {
  const rows = Array.from(
    { length: 120 },
    (_, index) => `A${index},"Som, ${index}"`,
  );
  const file = good(`code,name\n${rows.join("\n")}`);
  const parts = partsOf(file.columns, file.people);
  expect(parts.map(({ people }) => people.length)).toEqual([50, 50, 20]);
  for (const { csv, people } of parts) {
    const parsed = parseEmployeeCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.map(({ cells }) => cells.display_name)).toEqual(
      people.map(({ name }) => name),
    );
  }
});
