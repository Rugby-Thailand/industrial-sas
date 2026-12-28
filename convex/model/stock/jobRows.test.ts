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
    ["2569/12/31", "2026-12-31"],
    ["31/12/2569 2:30:00 PM", "2026-12-31"],
    ["31/12/2569 14:30 น.", "2026-12-31"],
    ["31-Dec-2026", "2026-12-31"],
    ["1 September 2026", "2026-09-01"],
    ["31 ธ.ค. 2569", "2026-12-31"],
    ["31 ธันวาคม 2569", "2026-12-31"],
    ["2026-12-31T08:30:00+07:00", "2026-12-31"],
    // A system that keeps midnight in Thailand as the evening before.
    ["2026-12-30T17:00:00.000Z", "2026-12-31"],
    // The number Excel keeps for 31 December 2026.
    ["46387", "2026-12-31"],
  ])("reads %s", (text, day) => expect(readDay(text)).toBe(day));

  it.each([
    "31/12/69",
    "31-Dec-26",
    "31 Foo 2026",
    "12/31/2026",
    "soon",
    "2026-02-30",
    "99999",
  ])("does not guess %s", (text) => expect(readDay(text)).toBeNull());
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

  it.each([
    ["Job Date,Job No,Qty", [undefined, "number", "ordered"]],
    ["Job,Job Status,Due", ["number", undefined, "deliveryOn"]],
    ["Customer Code,Customer Name,FO", [undefined, "customer", "number"]],
    [
      "Customer Part No.,Customer,Order No",
      ["productCode", "customer", "number"],
    ],
    ["Job no,Ship To,Delivery Date", ["number", undefined, "deliveryOn"]],
    ["Job no,Item,Description", ["number", undefined, "product"]],
    ["เลขที่งาน,จำนวนพาเลท,จำนวน (ชิ้น)", ["number", undefined, "ordered"]],
    ["เลขที่งาน,Qty,Order qty", ["number", undefined, "ordered"]],
    ["ใบสั่งผลิต,รหัสลูกค้า,ลูกค้า", ["number", undefined, "customer"]],
    // A mark that also separates cells, inside the name of a column.
    [
      "เลขที่งาน,ลูกค้า,สินค้า (ขนาด; จำนวน),วันส่ง",
      ["number", "customer", "product", "deliveryOn"],
    ],
  ])("are told from their neighbours: %s", (header, columns) => {
    const cells = columns.map((name, i) =>
      name === "deliveryOn"
        ? "2026-12-31"
        : name === "ordered"
          ? "5"
          : `cell ${i}`,
    );
    const [row] = readJobTable(`${header}\n${cells.join(",")}`)!.rows;
    const at = (name: string) => columns.indexOf(name);
    expect(row!.number).toBe(cells[at("number")]);
    for (const name of ["customer", "product", "productCode"] as const)
      expect(row![name]).toBe(cells[at(name)]);
    expect(row!.deliveryOn).toBe(cells[at("deliveryOn")]);
    expect(row!.ordered).toBe(at("ordered") < 0 ? undefined : 5);
  });

  it("must name the job number: nothing is read by its place", () => {
    expect(readJobTable("FO-1\tSiam\t100")).toBeNull();
    expect(readJobTable("customer,qty\nSiam,1")).toBeNull();
    expect(readJobTable("")).toBeNull();
  });

  it("keeps a cell of two lines, an inch and a comma together", () => {
    const table = readJobTable(
      [
        "Job No,Customer,Product,Qty",
        'FO-1,"Siam Print',
        'Co., Ltd.",Tape 2",500',
        "",
        '"FO-2","The ""A"" shop","2"" tape",1',
        '"FO-3,Siam,Box,2',
      ].join("\r\n"),
    );
    expect(table?.rows).toEqual([
      {
        ...{ ref: 2, number: "FO-1", customer: "Siam Print Co., Ltd." },
        ...{ product: 'Tape 2"', ordered: 500 },
      },
      {
        ...{ ref: 4, number: "FO-2", customer: 'The "A" shop' },
        ...{ product: '2" tape', ordered: 1 },
      },
      {
        ...{ ref: 5, number: '"FO-3', customer: "Siam" },
        ...{ product: "Box", ordered: 2 },
      },
    ]);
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
