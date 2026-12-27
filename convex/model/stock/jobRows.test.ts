import { describe, expect, it } from "vitest";

import en from "../../../messages/en/pallets.json";
import th from "../../../messages/th/pallets.json";
import { oneEach, readDay, readJobTable, type JobRow } from "./jobRows";

describe("a day in an exported table", () => {
  it.each([
    ["2026-12-31", "2026-12-31"],
    ["31/12/2569", "2026-12-31"],
    ["๓๑/๑๒/๒๕๖๙", "2026-12-31"],
    ["1-2-2027", "2027-02-01"],
    ["31.12.2026 00:00", "2026-12-31"],
    ["2026-12-31T08:30:00", "2026-12-31"],
    // The number Excel keeps for 31 December 2026.
    ["46387", "2026-12-31"],
  ])("reads %s", (text, day) => expect(readDay(text)).toBe(day));

  it.each(["31/12/69", "12/31/2026", "soon", "2026-02-30", "99999"])(
    "does not guess %s",
    (text) => expect(readDay(text)).toBeNull(),
  );
});

describe("the columns", () => {
  it("are found by their Thai names, below a title, in any order", () => {
    const table = readJobTable(
      [
        "รายการใบสั่งผลิต;;;;;;",
        "กำหนดส่ง;เลขที่ใบงาน;ชื่อลูกค้า;รหัสสินค้า;สินค้า;จำนวนต่อพาเลท;จำนวนสั่ง",
        "๒๘/๑๒/๒๕๖๙;FO ๖๙๑๒๐๑๔๕;สยามพริ้นท์;A-1;กล่อง;1,000;2,310",
        ";;;;;;2,310",
      ].join("\n"),
    );
    expect(table?.unread).toEqual([]);
    expect(table?.rows).toEqual([
      {
        ref: 3,
        number: "FO 69120145",
        customer: "สยามพริ้นท์",
        productCode: "A-1",
        product: "กล่อง",
        perPallet: 1000,
        ordered: 2310,
        deliveryOn: "2026-12-28",
      },
    ]);
  });

  it("are found by their English names, with quotes and empty cells", () => {
    const table = readJobTable(
      'Job No.,Customer,Part No,Part name,Qty,Delivery date\nFO-1,"Siam Print, Ltd",,Box,,\n',
    );
    expect(table?.rows).toEqual([
      { ref: 2, number: "FO-1", customer: "Siam Print, Ltd", product: "Box" },
    ]);
  });

  it.each(["th", "en"])("are the ones of the template (%s)", (locale) => {
    const { columns } = (locale === "th" ? th : en).PalletsOffice.import;
    const table = readJobTable(Object.values(columns).join(","));
    expect(table?.columns).toEqual(Object.keys(columns));
  });

  it.each(["วันส่ง", "วันที่ส่ง", "วันที่จัดส่ง", "กำหนดส่ง", "Due date"])(
    "know the day by %s",
    (name) =>
      expect(readJobTable(`เลขที่งาน,${name}`)?.columns).toEqual([
        "number",
        "deliveryOn",
      ]),
  );

  it("must name the job number: nothing is read by its place", () => {
    expect(readJobTable("FO-1\tSiam\t100")).toBeNull();
    expect(readJobTable("customer,qty\nSiam,1")).toBeNull();
    expect(readJobTable("")).toBeNull();
  });

  it("lists rows with a cell that cannot be read", () => {
    const table = readJobTable(
      "job no\tdue\tqty\tcustomer\nFO-1\ttomorrow\t5\tA\nFO-2\t\t1,5,0\tA\n\t\t5\tA",
    );
    expect(table?.rows).toEqual([]);
    expect(table?.unread.map(({ problem }) => problem.code)).toEqual([
      "ROW_DATE",
      "ROW_NUMBER",
      "IMPORT_NO_NUMBER",
    ]);
  });
});

it("takes a number that stands twice once, or not at all", () => {
  const row = (ref: number, number: string, ordered: number): JobRow => ({
    ref,
    number,
    ordered,
  });
  const { rows, twice, repeated } = oneEach([
    row(2, "FO-1", 10),
    row(3, "fo -1", 10),
    row(4, "FO-2", 10),
    row(5, "FO-2", 20),
  ]);
  expect(rows.map(({ ref }) => ref)).toEqual([2]);
  expect(twice.map(({ ref }) => ref)).toEqual([4, 5]);
  expect(repeated).toBe(1);
});
