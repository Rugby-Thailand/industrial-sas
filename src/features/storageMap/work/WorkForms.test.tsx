import {
  answer,
  calls,
  openPage,
  pallet,
  refuse,
  resetServer,
} from "../testing/work";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as csv from "@/lib/csv";
import { downloadCsv } from "@/lib/csv";
import { CODE } from "../../../../convex/model/authorization/featureRegistry";

vi.mock("@/lib/csv", async (original) => ({
  ...(await original<typeof csv>()),
  downloadCsv: vi.fn(),
}));

beforeEach(resetServer);
const press = (name: RegExp | string) =>
  userEvent.click(screen.getByRole("button", { name }));
const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("the settings of a spot", () => {
  const start = { at: "limits", id: "id-A2" } as const;

  it("sends only what changed", async () => {
    const seen = openPage(start);
    expect(
      screen.getByText("Room for 4 pallets: 2 on the floor, 2 high."),
    ).toBeVisible();
    type("Height", "1");
    expect(seen.layer.draft?.get("A2")).toMatchObject({ ph: 1_000 });
    await userEvent.click(
      screen.getByRole("radio", { name: "Closed for now" }),
    );
    await press("Save");
    expect(calls).toEqual([]);
    expect(screen.getByText("Say why it is closed.")).toBeVisible();
    type(/Reason/, " Wet floor ");
    await press("Save");
    expect(calls).toEqual([
      {
        name: "stock/placeSettings:save",
        args: {
          warehouseId: "warehouse",
          buildingId: "house",
          locationIds: ["id-A2"],
          set: { palletHeightMm: 1_000, closedReason: "Wet floor" },
        },
      },
    ]);
  });

  it("leaves alone what somebody else changed meanwhile", async () => {
    const seen = openPage(start);
    type("Height", "1");
    seen.change({ settings: [{ placeId: "id-A2", high: 1, w: 1_000 }] });
    expect(screen.getByLabelText("Height", { exact: false })).toHaveValue("1");
    await press("Save");
    expect(calls).toEqual([
      expect.objectContaining({
        args: expect.objectContaining({ set: { palletHeightMm: 1_000 } }),
      }),
    ]);
  });

  it("stops when the pallets would not fit", async () => {
    openPage({ at: "limits", id: "id-A1" });
    await press(/one less/);
    expect(screen.getByRole("alert")).toHaveTextContent(/A1/);
    await press("Save");
    expect(calls).toEqual([]);
  });

  it("goes back to the plan", async () => {
    openPage(start, { settings: [{ placeId: "id-A2", high: 1, ph: 900 }] });
    await press(/Back to the building plan/);
    await press("Save");
    expect(calls[0]!.args.set).toEqual({
      palletHeightMm: null,
      stackHigh: null,
    });
  });

  it("does not take the plan's number for an empty or unclear box", async () => {
    openPage(start, { settings: [{ placeId: "id-A2", high: 1 }] });
    const box = () => screen.getByRole("textbox", { name: /^Pallets on top/ });
    expect(box()).toHaveValue("1");
    for (const text of ["", "1o"]) {
      fireEvent.change(box(), { target: { value: text } });
      expect(box()).toHaveValue(text);
      await press("Save");
      expect(calls).toEqual([]);
    }
    expect(screen.getByText("Enter a number.")).toBeVisible();
    await press("Back to the building plan's values");
    expect(box()).toHaveValue("2");
    await press("Save");
    expect(calls[0]!.args.set).toEqual({ stackHigh: null });
  });

  it("shows a refusal at its field", async () => {
    refuse("stock/placeSettings:save", "SIZE");
    openPage(start);
    type("Width", "1");
    await press("Save");
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(await screen.findByRole("alert")).toBeVisible();
  });

  it("is not for everybody", () => {
    openPage(start, { rights: [CODE.stock.movePallets] });
    expect(screen.getByText("You may not change spots")).toBeVisible();
  });
});

describe("several spots", () => {
  it("takes whole areas and opens their settings", async () => {
    const seen = openPage({ at: "spots" });
    expect(screen.getByText(/Drag a box/)).toBeVisible();
    await userEvent.click(screen.getByRole("checkbox", { name: /^A/ }));
    expect(
      screen.getByRole("heading", { name: "3 spots selected" }),
    ).toBeVisible();
    await press("Take out A2");
    expect([...seen.desk.chosen]).toEqual(["id-A1", "id-A3"]);
    await press("Settings");
    expect(
      screen.getByRole("heading", { name: "Settings for 2 spots" }),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole("radio", { name: "Closed for now" }),
    );
    type(/Reason/, "Cleaning");
    await press("Change 2 spots");
    expect(calls).toEqual([
      {
        name: "stock/placeSettings:save",
        args: {
          warehouseId: "warehouse",
          buildingId: "house",
          locationIds: ["id-A1", "id-A3"],
          set: { closedReason: "Cleaning" },
        },
      },
    ]);
  });

  it("asks to choose spots first", () => {
    openPage({ at: "limits" });
    expect(screen.getByText("No spots are selected")).toBeVisible();
  });
});

describe("problems", () => {
  it("reports one about a pallet and its spot", async () => {
    openPage({ at: "problem", id: "top", tab: "pallet" });
    await press("Report");
    expect(screen.getByText("Choose what is wrong.")).toBeVisible();
    await userEvent.click(screen.getByRole("radio", { name: "Wrong label" }));
    type(/More about it/, "No code on it");
    await press("Report");
    expect(calls).toEqual([
      {
        name: "stock/problems:report",
        args: {
          warehouseId: "warehouse",
          buildingId: "house",
          reason: "WRONG_LABEL",
          palletId: "top",
          locationId: "id-A1",
          text: "No code on it",
        },
      },
    ]);
    expect(await screen.findByText("Problem reported")).toBeVisible();
  });

  it("settles one with what was done", async () => {
    answer("stock/problems:list", {
      items: [
        {
          id: "p1",
          number: "R-1",
          reason: "DAMAGED",
          at: 0,
          by: { id: "u", name: "Nok" },
          pallet: { id: "top", code: "P-top" },
          place: { id: "id-A1", code: "A1" },
        },
      ],
      cursor: null,
    });
    const seen = openPage({ at: "settle", id: "p1" });
    // An answer is chosen already; another one can be typed.
    expect(screen.getByRole("radio", { name: "Put right" })).toBeChecked();
    await userEvent.click(
      screen.getByRole("radio", { name: "Something else" }),
    );
    await press("Settled");
    expect(screen.getByText("Say what was done.")).toBeVisible();
    type(/In a few words/, "Wrapped again");
    await press("Settled");
    expect(calls).toEqual([
      {
        name: "stock/problems:settle",
        args: {
          warehouseId: "warehouse",
          problemId: "p1",
          note: "Wrapped again",
        },
      },
    ]);
    expect(await screen.findByText("Problem R-1 settled")).toBeVisible();
    expect(seen.layer.selected).toBeUndefined();
  });

  it("settles one without typing", async () => {
    answer("stock/problems:list", {
      items: [
        {
          id: "p1",
          number: "R-1",
          reason: "WRONG_LABEL",
          at: 0,
          by: { id: "u", name: "Nok" },
          pallet: { id: "top", code: "P-top" },
        },
      ],
      cursor: null,
    });
    openPage({ at: "settle", id: "p1" });
    await userEvent.click(screen.getByRole("radio", { name: "New label" }));
    await press("Settled");
    expect(calls[0]?.args).toMatchObject({ note: "New label" });
  });

  it("offers nothing more when somebody else settled it, and keeps the note", async () => {
    answer("stock/problems:list", {
      items: [
        {
          id: "p1",
          number: "R-1",
          reason: "DAMAGED",
          at: 0,
          by: { id: "u", name: "Nok" },
          place: { id: "id-A1", code: "A1" },
        },
      ],
      cursor: null,
    });
    const seen = openPage({ at: "settle", id: "p1" });
    await userEvent.click(
      screen.getByRole("radio", { name: "Something else" }),
    );
    type(/In a few words/, "Wrapped again");
    answer("stock/problems:list", { items: [], cursor: null });
    seen.change({});
    expect(screen.getByText("This problem is already settled.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Settled" })).toBeNull();
    const note = screen.getByRole("textbox", { name: /In a few words/ });
    expect(note).toHaveValue("Wrapped again");
    expect(note).toHaveAttribute("readonly");
  });
});

describe("the stock lists", () => {
  it("lists products, and follows the floor", async () => {
    const seen = openPage({ at: "stock" });
    const film = () => screen.queryByRole("button", { name: /^Film/ });
    expect(film()).toHaveTextContent("200 pcs");
    act(() => seen.desk.setFloor("2"));
    expect(film()).toBeNull();
    await press("Clear filter");
    await userEvent.click(film()!);
    expect(seen.opened).toEqual([{ at: "product", id: "film" }]);
  });

  it("counts pallets without a spot, but on no floor", async () => {
    const seen = openPage(
      { at: "stock" },
      {
        stock: [{ id: "one", at: "A1" }],
        waiting: [pallet("w1"), pallet("w2", { productId: "glue" })],
      },
    );
    const row = (name: RegExp) => screen.queryByRole("button", { name });
    expect(row(/^Film/)).toHaveTextContent("200 pcs");
    expect(row(/^Film/)).toHaveTextContent("1 waits for a spot");
    expect(row(/^Film/)).toHaveTextContent("2 pallets");
    expect(row(/^Glue/)).toHaveTextContent("1 pallet");
    act(() => seen.desk.setFloor("1"));
    expect(row(/^Film/)).toHaveTextContent("100 pcs");
    expect(row(/^Glue/)).toBeNull();
  });

  it("finds pallets without a spot by their lot and their code", () => {
    answer("stock/board:find", null);
    const lot = (id: string) => pallet(id, { lot: "LOT-9" });
    const seen = openPage(
      { at: "stock", tab: "lots" },
      {
        stock: [{ id: "one", at: "A1", pallet: { lot: "LOT-9" } }],
        waiting: [lot("w1"), pallet("w2")],
      },
    );
    const row = () => screen.getByRole("button", { name: /^LOT-9/ });
    act(() => seen.desk.setQuery("lot-9"));
    expect(row()).toHaveTextContent("2 × Film");
    act(() => seen.desk.setQuery("P-w1"));
    expect(row()).toHaveTextContent("1 × Film");
    expect(screen.queryByRole("button", { name: /^L1/ })).toBeNull();
  });

  it("follows the pressed entry of the legend", async () => {
    const seen = openPage(
      { at: "stock", tab: "products" },
      {
        stock: [
          { id: "fine", at: "A1" },
          { id: "torn", at: "A1", c: 1, pallet: { hold: "DAMAGED" } },
          { id: "glue", at: "A2", pallet: { productId: "glue" } },
        ],
      },
    );
    const row = (name: RegExp) => screen.queryByRole("button", { name });
    expect(row(/^Film/)).toHaveTextContent("200 pcs");
    // Only the pallet on hold, not the one that stands beside it.
    act(() => seen.desk.setLegend({ mode: "stock", key: "hold" }));
    expect(row(/^Film/)).toHaveTextContent("100 pcs");
    expect(row(/^Glue/)).toBeNull();
    // Of another colouring: the map shows everything, and so does the list.
    act(() => seen.desk.setLegend({ mode: "age", key: "age-3" }));
    expect(row(/^Glue/)).toBeVisible();
    act(() => seen.desk.setLegend({ mode: "stock", key: "hold" }));
    await press("Clear filter");
    expect(row(/^Glue/)).toBeVisible();
    expect(seen.desk.legend).toBeNull();
  });

  it("opens a lot by its page", async () => {
    answer("stock/lots:get", {
      id: "lot-1",
      code: "L1",
      product: { productId: "film" },
    });
    const seen = openPage({ at: "stock", tab: "lots" });
    await press(/^L1/);
    await waitFor(() =>
      expect(seen.opened).toEqual([{ at: "lot", id: "lot-1" }]),
    );
  });

  it("gives a lot from before lots were kept its record", async () => {
    // The same text is the lot of another product.
    answer("stock/lots:get", {
      id: "lot-1",
      code: "L1",
      product: { productId: "glue" },
    });
    const seen = openPage({ at: "stock", tab: "lots" });
    await press(/^L1/);
    await waitFor(() => expect(seen.opened).toEqual([{ at: "setLot" }]));
    expect(seen.desk.picked.size).toBeGreaterThan(1);
  });

  it("takes the pallets of the row along, not all of the lot", async () => {
    answer("stock/lots:get", null);
    const seen = openPage(
      { at: "stock", tab: "lots" },
      {
        stock: [
          { id: "here", at: "A1" },
          { id: "torn", at: "A1", c: 1, pallet: { hold: "DAMAGED" } },
          { id: "there", at: "A2" },
        ],
      },
    );
    act(() => seen.desk.setLegend({ mode: "stock", key: "hold" }));
    expect(screen.getByRole("button", { name: /^L1/ })).toHaveTextContent(
      "1 × Film",
    );
    await press(/^L1/);
    await waitFor(() => expect(seen.opened).toEqual([{ at: "setLot" }]));
    expect(seen.desk.picked).toEqual(new Set(["torn"]));
  });

  it("opens the product of an old lot for who may not change it", async () => {
    answer("stock/lots:get", null);
    const seen = openPage(
      { at: "stock", tab: "lots" },
      { rights: ["stock.pallets.move"] },
    );
    await press(/^L1/);
    await waitFor(() =>
      expect(seen.opened).toEqual([{ at: "product", id: "film" }]),
    );
  });

  it("selects every spot of the list", async () => {
    const seen = openPage({ at: "stock", tab: "spots" });
    await press("Select all 5");
    expect(seen.opened).toEqual([{ at: "spots" }]);
    expect(seen.desk.chosen.size).toBe(5);
  });

  it("exports spot pieces rounded and without incoming move targets", async () => {
    vi.mocked(downloadCsv).mockClear();
    openPage(
      { at: "stock", tab: "spots" },
      {
        stock: [
          { id: "a", at: "A1", pallet: { pieces: 0.1 } },
          { id: "b", at: "A1", l: 1, pallet: { pieces: 0.2 } },
          {
            id: "a",
            at: "A2",
            stored: false,
            pallet: { pieces: 0.1, holdId: "other" },
          },
        ],
      },
    );
    await press("Export for Excel");
    expect(downloadCsv).toHaveBeenCalledTimes(1);
    const [, content] = vi.mocked(downloadCsv).mock.calls[0]!;
    const rows = content.split("\r\n");
    const rowOf = (spot: string) =>
      rows.find((line) => line.startsWith(`"${spot}",`));
    expect(rowOf("A1")).toContain(',"0.3",');
    expect(rowOf("A2")).toContain(',"0",');
  });

  it("speaks Thai", () => {
    openPage({ at: "stock", tab: "spots" }, { locale: "th" });
    expect(screen.getByRole("radio", { name: "ช่อง" })).toBeChecked();
    expect(
      screen.getByRole("button", { name: /^A1 · 3 จาก 4 · / }),
    ).toBeVisible();
  });
});

describe("search", () => {
  it("finds pallets that have no spot, and shipments", async () => {
    answer("stock/shipments:list", {
      items: [
        {
          id: "s1",
          number: "S-9",
          reference: "note-w9",
          to: { name: "Blue Shop" },
          leavesOn: "2026-12-26",
        },
      ],
      more: false,
    });
    const seen = openPage(
      { at: "results" },
      { waiting: [pallet("w9", { code: "P-W9" })] },
    );
    expect(screen.getByText("What are you looking for?")).toBeVisible();
    act(() => seen.desk.setQuery("w9"));
    expect(await screen.findByRole("button", { name: /P-W9/ })).toBeVisible();
    await press(/Blue Shop/);
    expect(seen.opened).toEqual([{ at: "shipment", id: "s1" }]);
  });

  it("finds what already left or came in, each once", async () => {
    answer("stock/deliveries:list", {
      items: [
        {
          id: "d1",
          number: "D-1",
          reference: "dn-7",
          supplierName: "Film Maker",
          expectedOn: "2026-12-26",
        },
      ],
      more: false,
    });
    const at = Date.parse("2026-12-20T03:00:00Z");
    answer("stock/papers:find", {
      items: [
        { kind: "sent", id: "x1", name: "Blue Shop", paper: "DN-77", at },
        { kind: "came", id: "d1", name: "Film Maker", paper: "DN-7", at },
        { kind: "came", id: "d2", name: "Glue Maker", paper: "DN-78", at },
        { kind: "closed", id: "d3", name: "Tape Maker", paper: "DN-79", at },
      ],
      more: true,
    });
    const seen = openPage({ at: "results" });
    act(() => seen.desk.setQuery("dn-7"));
    expect(
      await screen.findByRole("button", { name: /Glue Maker/ }),
    ).toHaveTextContent(/Received: .*DN-78/);
    expect(screen.getByRole("button", { name: /Tape/ })).toHaveTextContent(
      /Closed: .*DN-79/,
    );
    const film = screen.getAllByRole("button", { name: /Film Maker/ });
    expect(film).toHaveLength(1);
    expect(film[0]).toHaveTextContent("Delivery: ");
    expect(
      screen.getByText(/more shipments and deliveries than shown/),
    ).toBeVisible();
    await press(/Blue Shop/);
    expect(seen.opened).toEqual([{ at: "sent", id: "x1" }]);
  });

  it("does not say that a missing pallet needs a spot", async () => {
    answer("stock/board:find", null);
    const seen = openPage(
      { at: "results" },
      { missing: [{ ...pallet("m1"), missingSince: 1 }] },
    );
    act(() => seen.desk.setQuery("P-m1"));
    const row = await screen.findByRole("button", { name: /P-m1/i });
    expect(row.closest("li") ?? row).toHaveTextContent("Missing");
    expect(row.closest("li") ?? row).not.toHaveTextContent("Needs a spot");
  });

  it("offers the building the code is in", async () => {
    answer("stock/board:find", {
      kind: "place",
      id: "far",
      code: "Z9",
      buildingId: "other",
      active: true,
    });
    const seen = openPage({ at: "results" });
    act(() => seen.desk.setQuery("Z9"));
    expect(await screen.findByText("Z9 is in Other house")).toBeVisible();
    await press("Go there");
    expect(seen.options[0]).toMatchObject({ buildingId: "other" });
  });

  it("counts the pallets that still wait for a spot", async () => {
    answer("stock/board:find", null);
    const seen = openPage(
      { at: "results" },
      {
        stock: [{ id: "one", at: "A1" }],
        waiting: [pallet("w1"), pallet("w2")],
      },
    );
    act(() => seen.desk.setQuery("Film"));
    const row = await screen.findByRole("button", { name: /^Film/ });
    expect(row).toHaveTextContent("3 pallets");
    expect(row).toHaveTextContent("1 spot");
    expect(row).toHaveTextContent("2 pallets wait for a spot");
  });

  it("counts a lot of each product, also what has no spot", async () => {
    answer("stock/board:find", null);
    const seen = openPage(
      { at: "results" },
      {
        stock: [{ id: "one", at: "A1", pallet: { lot: "LOT-9" } }],
        waiting: [
          pallet("w1", { lot: "LOT-9" }),
          pallet("w2", { lot: "LOT-9", productId: "glue" }),
        ],
      },
    );
    act(() => seen.desk.setQuery("lot-9"));
    const rows = await screen.findAllByRole("button", { name: /^LOT-9/ });
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/Film.*2 pallets/),
      expect.stringMatching(/Glue.*1 pallet$/),
    ]);
  });

  it("says when nothing matches", async () => {
    answer("stock/board:find", null);
    const seen = openPage({ at: "results" });
    act(() => seen.desk.setQuery("zzz"));
    expect(await screen.findByText("Nothing matches “zzz”")).toBeVisible();
  });
});
