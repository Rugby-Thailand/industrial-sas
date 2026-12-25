import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { stockImportRefs } from "@/lib/convex/stockApi";
import { downloadCsv } from "@/lib/csv";
import type * as Csv from "@/lib/csv";
import { readRows } from "../../../../convex/model/stock/importRows";
import {
  command,
  COUNTER,
  now,
  openPage,
  refusal,
  serve,
  setUpCounting,
  written,
} from "../testing/counting";

vi.mock("@/lib/csv", async (original) => ({
  ...(await original<typeof Csv>()),
  downloadCsv: vi.fn(),
}));
setUpCounting();

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => userEvent.click(button(name));
const paste = (text: string) =>
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
const says = async (text: string) =>
  expect(await screen.findByText(text)).toBeVisible();

interface Row {
  readonly line: number;
  readonly product: string;
  readonly pieces: number;
  readonly pallets: number;
  readonly lot?: string;
  readonly place?: string;
}
/** Knows film and tea. A3 is full. */
const check = vi.fn(({ rows }: { rows: readonly Row[] }) => ({
  more: false,
  items: rows.map(
    ({ line, product, pieces, pallets, lot = "MADE-UP", place }) =>
      /film|tea/i.test(product)
        ? {
            line,
            productId: /film/i.test(product) ? "film" : "tea",
            product: /film/i.test(product) ? "Stretch film" : "Green tea",
            pieces,
            pallets,
            lot,
            ...(place === "A3"
              ? { waits: { code: "ROW_NO_ROOM", values: { place } } }
              : place
                ? { place }
                : {}),
          }
        : {
            line,
            problem: { code: "ROW_PRODUCT_UNKNOWN", values: { product } },
          },
  ),
}));
const open = (locale: "en" | "th" = "en") => {
  serve(stockImportRefs.check, (args) => check(args as never));
  return openPage("import", { locale });
};
const TABLE = [
  "Product\tPieces on a pallet\tPallets\tLot\tBest before\tSpot",
  "film\t40\t2\tSF-1\t\tA1",
  "tea\t48\t3\t\t\tA3",
  "cola\t10\t1\t\t\tA2",
  "tea\tmany\t1\t\t\t",
].join("\n");

describe("adding stock from a table", () => {
  it("checks every row and adds the good ones", async () => {
    const run = command(stockImportRefs.run);
    open();
    paste(TABLE);
    await says(
      "2 of 4 rows are ready · 2 are left out · 3 pallets will wait for a spot",
    );
    const wrong = within(
      screen.getByRole("region", { name: /Rows with a mistake/ }),
    );
    expect(wrong.getAllByText(/^Row \d/).map((e) => e.textContent)).toEqual([
      "Row 4 · cola",
      "Row 5 · tea",
    ]);
    expect(
      screen.getByText("There is no product “cola” in this warehouse."),
    ).toBeVisible();
    await press("Add 5 pallets");
    await says("All 5 pallets are added");
    expect(run).toHaveBeenCalledExactlyOnceWith({
      warehouseId: "w1",
      buildingId: "b1",
      first: true,
      rows: [
        {
          line: 2,
          product: "film",
          pieces: 40,
          pallets: 2,
          lot: "SF-1",
          place: "A1",
        },
        // The spot is full, so these are not sent there.
        {
          line: 3,
          product: "tea",
          pieces: 48,
          pallets: 3,
          lot: "MADE-UP",
        },
      ],
    });
    await says("3 of them wait for a spot. You find them under To do.");
    await press("Put them away");
    expect(now.page()).toBe("b1/todo/put");
  });

  it("keeps the rows with a mistake for the next go", async () => {
    command(stockImportRefs.run);
    open();
    paste(TABLE);
    await screen.findByText(/2 of 4 rows are ready/);
    await press("Add 5 pallets");
    await says("All 5 pallets are added");
    await says("2 rows were left out. They are still in the table.");
    await press("Go on with the other rows");
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe(
      [0, 3, 4].map((row) => TABLE.split("\n")[row]).join("\n"),
    );
    await says("0 of 2 rows are ready · 2 are left out");
    // The numbers are new, so each says what it is about.
    expect(screen.getByText("Row 2 · cola")).toBeVisible();
    expect(screen.getByText("Row 3 · tea")).toBeVisible();
  });

  it("finds two dates for one new lot in different parts of a table", async () => {
    // The server sees 200 rows at once.
    const day = vi.fn(({ rows }: { rows: readonly Row[] }) => {
      const answer = check({ rows });
      return {
        ...answer,
        items: answer.items.map((item, i) => ({
          ...item,
          ...("expiresOn" in rows[i]! ? { expiresOn: rows[i].expiresOn } : {}),
        })),
      };
    });
    serve(stockImportRefs.check, (args) => day(args as never));
    openPage("import");
    paste(
      [
        ...Array.from({ length: 200 }, () => "film;1;1;L1;;"),
        "film;1;1;L1;2030-01-31;",
      ].join("\n"),
    );
    await says(
      "Lot L1 is known without a best-before date. Correct the lot first.",
    );
    expect(day.mock.calls.map(([{ rows }]) => rows.length)).toContain(1);
  });

  it("says what is missing in place of a button that does nothing", async () => {
    open();
    await press("Add pallets");
    await says("Paste the rows first, or open a file.");
    paste("cola;10");
    await says("0 of 1 row is ready · 1 is left out");
    await press("Add pallets");
    await says("No row can be added yet. Correct the rows below.");
    expect(screen.getByRole("textbox")).toHaveAttribute("aria-invalid", "true");
  });

  it("opens a file, and refuses a workbook", async () => {
    open();
    const input = screen.getByLabelText<HTMLInputElement>("Open a CSV file", {
      selector: "input",
    });
    await userEvent.upload(
      input,
      new File([new Uint8Array([0x50, 0x4b, 3, 4])], "stock.csv"),
    );
    await says(
      "This is an Excel workbook. Save it as CSV first, or copy the cells and paste them here.",
    );
    await userEvent.upload(input, new File(["film,40,2"], "stock.csv"));
    await says("1 of 1 row is ready · 2 pallets will wait for a spot");
    expect(screen.queryByText(/This is an Excel workbook/)).toBeNull();
  });

  it.each(["en", "th"] as const)(
    "gives an empty table (%s) that it can read again",
    async (locale) => {
      open(locale);
      await press(locale === "en" ? "Get an empty table" : /ตารางเปล่า/);
      const [, file] = vi.mocked(downloadCsv).mock.lastCall!;
      const [read] = readRows(
        `${file.trimEnd()}\nStretch film,40,2,L9,2027-03-31,A1`,
      );
      expect(read).toMatchObject({
        row: {
          product: "Stretch film",
          pieces: 40,
          pallets: 2,
          lot: "L9",
          expiresOn: "2027-03-31",
          place: "A1",
        },
      });
    },
  );

  it("needs the right to approve", () => {
    openPage("import", { rights: COUNTER });
    expect(screen.getByText("You cannot add stock from a file")).toBeVisible();
  });
});

/** Three parts, as one part holds twenty pallets. */
const LARGE = "film;40;20;L1;;A1\ntea;48;20;;;\ntea;48;5;;;";
/** Holds back each answer until the test gives it. */
function slowRun() {
  const waiting: ((answer: unknown) => void)[] = [];
  const run = command(
    stockImportRefs.run,
    () => new Promise((resolve) => waiting.push(resolve)),
  );
  const reply = async (answer: unknown = written()) => {
    await waitFor(() => expect(waiting).toHaveLength(1));
    waiting.pop()!(answer);
  };
  return { run, reply };
}

describe("a large table", () => {
  it("goes in parts, stops when asked and goes on after a reload", async () => {
    const { run, reply } = slowRun();
    const view = open();
    paste(LARGE);
    await waitFor(() => expect(button("Add 45 pallets")).toBeEnabled());
    await press("Add 45 pallets");
    await says("0 of 45 pallets added");
    await reply();
    await says("20 of 45 pallets added");
    await press("Stop");
    expect(button("Stop")).toBeDisabled();
    // The part under way is still added.
    await reply();
    await says("40 of 45 pallets added");
    await says(
      "It stopped here. What was added stays, and nothing is added twice.",
    );

    view.unmount();
    open();
    await says("40 of 45 pallets added");
    await press("Continue");
    await reply();
    await says("All 45 pallets are added");
    expect(run.mock.calls.map(([{ first }]) => first)).toEqual([
      true,
      false,
      false,
    ]);
    expect(new Set(run.requests).size).toBe(3);
    await press("Add another table");
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("sends a part again as the same request when no answer came", async () => {
    let online = false;
    const run = command(stockImportRefs.run, () => {
      if (!online) throw new Error("offline");
      return written();
    });
    open();
    paste("film;40;2;;;A1");
    await waitFor(() => expect(button("Add 2 pallets")).toBeEnabled());
    await press("Add 2 pallets");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "There was no answer. Check the connection, then continue.",
    );
    online = true;
    await press("Continue");
    await says("All 2 pallets are added");
    await says("Every pallet is on its spot.");
    expect(run.requests).toHaveLength(2);
    expect(new Set(run.requests).size).toBe(1);
  });

  it("leaves out a row that is refused meanwhile", async () => {
    const run = command(
      stockImportRefs.run,
      ({ rows }: { rows: readonly Row[] }) =>
        rows.some(({ line }) => line === 2)
          ? refusal("ROW_PRODUCT_UNKNOWN", { product: "tea", line: 2 }, "rows")
          : written(),
    );
    open();
    paste("film;40;2;;;A1\ntea;48;3;;;");
    await waitFor(() => expect(button("Add 5 pallets")).toBeEnabled());
    await press("Add 5 pallets");
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Row 2: .*tea/);
    await press("Continue without row 2");
    await says("All 2 pallets are added");
    expect(run.mock.lastCall![0]).toMatchObject({
      first: true,
      rows: [{ line: 1 }],
    });
    expect(new Set(run.requests).size).toBe(2);
    await says("1 row was left out. It is still in the table.");
    await press("Go on with the other rows");
    expect(screen.getByRole("textbox")).toHaveValue("tea;48;3;MADE-UP-2;;");
  });
});
