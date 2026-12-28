import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
  chooseOption,
  selectOptionLabels,
} from "@tests/fixtures/select-control";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { historyRefs, stockReportRefs } from "@/lib/convex/stockApi";
import type * as csv from "@/lib/csv";
import { downloadCsv } from "@/lib/csv";
import { CODE } from "../../../../convex/model/authorization/featureRegistry";
import {
  answered,
  now,
  OFFICE_RIGHTS,
  openOffice,
  query,
  setUpPlacing,
} from "../testing/office";
import { daysOf, niceTop } from "./reporting";

vi.mock("@/lib/csv", async (original) => ({
  ...(await original<typeof csv>()),
  downloadCsv: vi.fn(),
}));
setUpPlacing();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const at = (moment: string) => Date.parse(moment);
const NOI = { id: "u1", name: "Noi" };
const LEK = { id: "u2", name: "Lek" };
const change = (id: string, over: object = {}) => ({
  id,
  buildingId: "b1",
  at: at("2027-01-10T02:05:00Z"),
  by: NOI,
  kind: "MOVED",
  text: { key: "pallets.moved", values: { pallets: 1, place: "A2" } },
  lines: [],
  ...over,
});

beforeEach(() => vi.mocked(downloadCsv).mockClear());

const PEOPLE = [LEK, NOI];

describe("history", () => {
  beforeEach(() => query(historyRefs.people, () => answered(PEOPLE)));
  const entries = [
    change("h3"),
    // Half past midnight in Bangkok, though still the 8th in London.
    change("h2", { at: at("2027-01-08T17:30:00Z"), by: LEK, reason: "LOST" }),
    change("h1", {
      at: at("2027-01-08T09:00:00Z"),
      undone: { by: LEK, at: at("2027-01-08T10:00:00Z") },
    }),
  ];

  it("groups the changes by day and opens one", async () => {
    query(historyRefs.entries, () =>
      answered({ items: entries, cursor: null }),
    );
    openOffice("at=reports");
    const days = screen.getAllByRole("heading", { level: 3 });
    expect(days.map((day) => day.textContent)).toEqual([
      "Today",
      "Yesterday",
      "Fri 8 Jan",
    ]);
    const on = (day: string) =>
      within(screen.getByRole("region", { name: day })).getByRole("button");
    expect(on("Yesterday")).toHaveTextContent(/Lost.*00:30.*Lek/);
    expect(on("Fri 8 Jan")).toHaveTextContent(/Undone.*16:00.*Noi/);
    query(historyRefs.entry, () => undefined);
    fireEvent.click(
      within(screen.getByRole("region", { name: "Yesterday" })).getByRole(
        "button",
      ),
    );
    await waitFor(() => expect(now.page()).toBe("entry/h2"));
  });

  it("asks for one type, one person and some days, and keeps the choice", async () => {
    const asked = vi.fn(({ byUserId }: Record<string, unknown>) =>
      answered({
        items: byUserId
          ? entries.filter(({ by }) => by.id === byUserId)
          : entries,
        cursor: null,
      }),
    );
    query(historyRefs.entries, asked);
    query(historyRefs.entry, () => undefined);
    openOffice("at=reports", { building: "b2" });
    chooseOption("Type of change", "Moved");
    chooseOption("Who did it", "Lek");
    chooseOption("Period", "Last 7 days");
    expect(asked).toHaveBeenLastCalledWith({
      warehouseId: "w1",
      buildingId: "b2",
      kinds: ["MOVED"],
      byUserId: "u2",
      from: "2027-01-04",
      limit: 15,
    });
    // Everybody can still be chosen, not only who is in the list now.
    expect(selectOptionLabels("Who did it")).toEqual([
      "Everyone",
      "Lek",
      "Noi",
    ]);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
    fireEvent.click(
      within(screen.getByRole("region", { name: "Yesterday" })).getByRole(
        "button",
      ),
    );
    await waitFor(() => expect(now.page()).toBe("entry/h2"));
    now.desk().back();
    await waitFor(() => expect(now.page()).toBe("reports"));
    expect(screen.getByLabelText("Period")).toHaveTextContent("Last 7 days");
  });

  it("says when the last day is before the first", () => {
    query(historyRefs.entries, () => answered({ items: [], cursor: null }));
    openOffice("at=reports");
    expect(screen.getByText("Nothing has happened here yet.")).toBeVisible();
    chooseOption("Period", "Choose days");
    const day = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    day("From", "2027-01-05");
    day("To", "2027-01-03");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The last day is before the first one.",
    );
    expect(button("Export")).toBeDisabled();
    chooseOption("Period", "Any day");
  });

  it("exports every page, also after an empty one", async () => {
    query(historyRefs.entries, () =>
      answered({ items: entries, cursor: null }),
    );
    const line = { product: "Green tea", lot: "L1", pieces: -5, value: -100 };
    const pages: Record<string, object> = {
      first: { items: [], cursor: "second" },
      second: {
        items: [
          change("h1", {
            reason: "DAMAGED,TOO_MANY",
            lines: [line, { ...line, reason: "TOO_MANY" }],
          }),
        ],
        cursor: "third",
      },
      third: { items: [change("h0")], cursor: null },
    };
    const asked = vi.fn(({ cursor }: Record<string, unknown>) =>
      answered(pages[(cursor as string | undefined) ?? "first"]),
    );
    query(stockReportRefs.historyRows, asked);
    openOffice("at=reports");
    chooseOption("Who did it", "Noi");
    fireEvent.click(button("Export"));
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    expect(asked).toHaveBeenLastCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      byUserId: "u1",
      cursor: "third",
    });
    const [file, content] = vi.mocked(downloadCsv).mock.calls[0]!;
    expect(file).toMatch(/^history-.*-2027-01-10\.csv$/);
    const rows = content.split("\r\n");
    expect(rows).toHaveLength(4);
    // Goods with their own reason show that one, others all of the change.
    expect(rows[1]).toContain("Damaged");
    expect(rows[2]).not.toContain("Damaged");
    expect(rows[1]).toContain('"2027-01-10","09:05","Moved","Noi"');
    // Below zero, and still a number for Excel.
    expect(rows[1]).toContain('"Green tea","L1","-5"');
  });

  it("makes no file of an older choice", async () => {
    query(historyRefs.entries, () =>
      answered({ items: entries, cursor: null }),
    );
    let answer!: (page: object) => void;
    query(
      stockReportRefs.historyRows,
      () => new Promise((resolve) => (answer = resolve)),
    );
    openOffice("at=reports");
    fireEvent.click(button("Export"));
    expect(button("Export")).toBeDisabled();
    chooseOption("Who did it", "Lek");
    answer(answered({ items: [change("h1")], cursor: null }));
    await waitFor(() => expect(button("Export")).toBeEnabled());
    expect(downloadCsv).not.toHaveBeenCalled();
  });

  it("makes no file when a page cannot be read", async () => {
    query(historyRefs.entries, () =>
      answered({ items: entries, cursor: null }),
    );
    query(stockReportRefs.historyRows, ({ cursor }) =>
      cursor
        ? { ok: false, requestId: "r9" }
        : answered({ items: [change("h1")], cursor: "next" }),
    );
    openOffice("at=reports");
    fireEvent.click(button("Export"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The file could not be made.",
    );
    expect(downloadCsv).not.toHaveBeenCalled();
    expect(button("Export")).toBeEnabled();
  });
});

describe("value", () => {
  const value = {
    value: 12_500,
    old: 2_000,
    expired: 500,
    oldDays: 90,
    coming: { value: 830, free: 2 },
    products: [
      {
        productId: "tea",
        product: "Green tea",
        sku: "T-1",
        unit: "boxes",
        pieces: 300,
        value: 12_450,
        share: 0.996,
      },
      {
        productId: "film",
        product: "Stretch film",
        sku: "F-1",
        unit: "rolls",
        pieces: 1,
        value: 50,
        share: 0.004,
      },
    ],
    lots: [
      {
        productId: "tea",
        product: "Green tea",
        sku: "T-1",
        unit: "boxes",
        lot: "L1",
        lotId: "l1",
        pallets: 3,
        pieces: 300,
        unitCost: 41.5,
        value: 12_450,
      },
      {
        productId: "film",
        product: "Stretch film",
        sku: "F-1",
        unit: "rolls",
        lot: "L2",
        lotId: "l2",
        pallets: 1,
        pieces: 40,
        value: 0,
      },
    ],
    more: false,
  };

  it("shows what the stock is worth and where a cost is missing", async () => {
    query(stockReportRefs.value, () => answered(value));
    openOffice("at=reports&tab=value");
    expect(screen.getByText(/12,500/)).toBeVisible();
    expect(
      screen.getByText("1 lot has no cost yet, so it is not in this number."),
    ).toBeVisible();
    expect(
      button(/^Stretch film.*under 1% of the value · 1 rolls/),
    ).toBeVisible();
    expect(
      screen.getByText(
        /^at cost · .*830.* on the way · 2 pallets without a cost on the way/,
      ),
    ).toBeVisible();
    fireEvent.click(button("Export"));
    const [, content] = vi.mocked(downloadCsv).mock.calls[0]!;
    expect(content).toContain('"Green tea","L1","3","300","41.5","12450"');
    // Not known is not the same as free.
    expect(content).toContain('"Stretch film","L2","1","40","",""');
    fireEvent.click(button("Add cost"));
    await waitFor(() => expect(now.page()).toBe("lotEdit/l2"));
  });

  it("says what comes to an empty building", () => {
    query(stockReportRefs.value, () =>
      answered({
        ...value,
        value: 0,
        coming: { value: 0, free: 1 },
        products: [],
        lots: [],
      }),
    );
    openOffice("at=reports&tab=value");
    expect(
      screen.getByText(/1 pallet without a cost on the way/),
    ).toBeVisible();
  });

  it("is only there for who may see costs", () => {
    query(historyRefs.people, () => answered(PEOPLE));
    query(historyRefs.entries, () => answered({ items: [], cursor: null }));
    openOffice("at=reports&tab=value", {
      grants: OFFICE_RIGHTS.filter((code) => code !== CODE.stock.seeCosts),
    });
    expect(screen.queryByRole("radio", { name: "Value" })).toBeNull();
    expect(screen.getByRole("radio", { name: "History" })).toBeChecked();
  });
});

describe("losses", () => {
  const months = ["08", "09", "10", "11", "12"]
    .map((month) => ({ month: `2026-${month}`, pieces: 0, value: 0 }))
    .concat({ month: "2027-01", pieces: 12, value: 900 });
  const losses = {
    since: "2026-08-01",
    lost: { pieces: 12, value: 900 },
    foundAgain: { pieces: 2, value: 100 },
    months,
    reasons: [
      { reasons: ["LOST"], pieces: 10, value: 100 },
      { reasons: ["DAMAGED"], pieces: 2, value: 800 },
    ],
    products: [
      {
        productId: "tea",
        product: "Green tea",
        sku: "T-1",
        unit: "boxes",
        pieces: 12,
        value: 900,
      },
    ],
    more: false,
  };
  const reasons = () =>
    within(screen.getByRole("region", { name: /By reason/ }))
      .getAllByRole("listitem")
      .map((row) => row.textContent);

  it("counts in pieces or money, the largest loss first", () => {
    query(stockReportRefs.losses, () => answered(losses));
    openOffice("at=reports&tab=losses");
    expect(screen.getByText("lost since August 2026")).toBeVisible();
    expect(reasons()[0]).toContain("Lost");
    fireEvent.click(screen.getByRole("radio", { name: "Money" }));
    expect(reasons()[0]).toContain("Damaged");
    expect(screen.getByText(/100\.00 turned up again/)).toBeVisible();
    // The newest month stands above the columns, another by the keyboard.
    const above = () => screen.getByRole("status");
    expect(above()).toHaveTextContent("January 2027");
    fireEvent.keyDown(screen.getByRole("img"), { key: "ArrowLeft" });
    expect(above()).toHaveTextContent("December 2026");
    fireEvent.click(button("Show as table"));
    expect(
      screen.getByRole("row", { name: /January 2027 .*900/ }),
    ).toBeVisible();
  });

  it("says when a loss is worth more than it seems", () => {
    query(stockReportRefs.losses, () => answered({ ...losses, unpriced: 10 }));
    openOffice("at=reports&tab=losses");
    const hint = () => screen.queryByText(/without a cost are not in/);
    expect(hint()).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Money" }));
    expect(hint()).toHaveTextContent(/^10 /);
  });

  it("has no money without the right, and says when nothing was lost", () => {
    const pieces = ({ pieces: count }: { pieces: number }) => ({
      pieces: count,
    });
    query(stockReportRefs.losses, () =>
      answered({
        ...losses,
        lost: { pieces: 0 },
        foundAgain: { pieces: 0 },
        months: months.map(({ month, ...sum }) => ({ month, ...pieces(sum) })),
        reasons: [],
        products: [],
      }),
    );
    openOffice("at=reports&tab=losses");
    expect(screen.getByText("Nothing was lost.")).toBeVisible();
    expect(screen.queryByRole("radio", { name: "Money" })).toBeNull();
  });
});

describe("in and out", () => {
  const weeks = Array.from({ length: 12 }, (_, i) => ({
    from: `2026-${i < 9 ? "10" : "12"}-${String(i + 10)}`,
    in: i * 10,
    out: 5,
  }));
  const line = (productId: string, product: string, days: number | null) => ({
    productId,
    product,
    sku: "",
    unit: "boxes",
    pieces: 100,
    perDay: days === null ? 0 : 100 / days,
    days,
  });

  it("shows the weeks of one product and how long the stock lasts", async () => {
    const asked = vi.fn(() =>
      answered({
        weeks,
        fromSheets: 0,
        lasting: [
          line("tea", "Green tea", 20),
          line("film", "Stretch film", 5_000),
          line("old", "Old one", null),
        ],
        more: false,
        moreDays: true,
      }),
    );
    query(stockReportRefs.flow, asked);
    openOffice("at=reports&tab=flow");
    expect(screen.getByText("20 d")).toBeVisible();
    expect(screen.getByText("2 years +")).toBeVisible();
    expect(screen.getByText("Hardly any leaves")).toBeVisible();
    expect(screen.getByText(/The oldest ones are left out/)).toBeVisible();
    expect(screen.queryByText(/The real figures are higher/)).toBeNull();
    expect(screen.queryByText(/were old sheets/)).toBeNull();
    fireEvent.click(button("Show as table"));
    expect(screen.getAllByRole("row")).toHaveLength(13);
    fireEvent.click(button("Choose product"));
    expect(screen.queryByRole("button", { name: "Choose product" })).toBeNull();
    fireEvent.click(button("All products"));
    fireEvent.click(button(/Green tea/));
    await waitFor(() => expect(now.page()).toBe("product/tea"));
  });

  it("says how much of what came in was here already, on old sheets", () => {
    const flow = { lasting: [], more: false, moreDays: false };
    query(stockReportRefs.flow, () =>
      answered({ ...flow, weeks, fromSheets: 470 }),
    );
    openOffice("at=reports&tab=flow");
    expect(screen.getByText(/470.*were old sheets/)).toBeVisible();
  });
});

describe("figures", () => {
  it("ends the axis on a round number", () => {
    expect([0, 1, 12, 20, 21, 999].map(niceTop)).toEqual([
      1, 1, 20, 20, 25, 1_000,
    ]);
  });
  it("counts today as one of the days", () => {
    expect(daysOf("week", {}, "2027-01-03")).toEqual({ from: "2026-12-28" });
    expect(
      daysOf("days", { from: "", to: "2027-01-01" }, "2027-01-03"),
    ).toEqual({ to: "2027-01-01" });
  });
});
