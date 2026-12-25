import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  historyRefs,
  lotRefs,
  palletRefs,
  stockProductRefs,
} from "@/lib/convex/stockApi";
import {
  answer,
  command,
  LEAD,
  lot,
  lotPallet,
  now,
  on,
  openPage,
  place,
  pallet,
  product,
  query,
  refusal,
  setUpGoods,
} from "../testing/goods";

setUpGoods();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const serveProduct = (over = {}) =>
  query(stockProductRefs.detail, () => answer(product(over)));
const serveLot = (over = {}) => {
  query(lotRefs.get, () => answer(lot(over)));
  query(historyRefs.about, () => answer({ items: [], cursor: null }));
};
const teaPallet = (id: string, over = {}) =>
  pallet(id, { productId: "tea", lot: "GT-1", expires: "2027-06-01", ...over });

describe("one product", () => {
  const world = {
    standing: [
      on("A1", pallet("new", { since: Date.parse("2027-01-08T03:00:00Z") })),
      on("A2", pallet("old", { since: Date.parse("2026-11-01T03:00:00Z") })),
    ],
    waiting: [pallet("w1"), pallet("w2", { w: null, d: null, h: null })],
  };

  it("leads with what is free, coming and how long it lasts", () => {
    serveProduct();
    openPage("product/film", world);
    const figures = within(screen.getByLabelText("Stock of this product"));
    expect(figures.getByText("80")).toBeVisible();
    expect(figures.getByText("30 days")).toBeVisible();
    expect(screen.getByText(/^[\d,]+ \/ [\d,]+ rolls$/)).toBeVisible();
    expect(screen.getByText("80 short")).toBeVisible();
    // What the pallets are for, beside the bar.
    expect(screen.getByText("Going out")).toHaveTextContent("Going out1");
  });

  it("lists the spots in leaving order and lights them", () => {
    serveProduct();
    openPage("product/film", world);
    const spots = screen
      .getAllByRole("button", { name: /^A\d/ })
      .map((row) => row.textContent);
    expect(spots[0]).toMatch(/^A2/);
    expect(spots[1]).toMatch(/^A1/);
    expect(now.layer().filter?.places).toEqual(new Set(["A2", "A1"]));
    expect(now.layer().legend).toBe("Lit spots have Stretch film.");
  });

  it("shows no spots before all pallets are read", () => {
    serveProduct();
    openPage("product/film", { ...world, loading: "stock" });
    expect(screen.queryByRole("button", { name: /^A\d/ })).toBeNull();
    expect(now.layer().filter).toBeUndefined();
    now.change({ loading: "stock" });
    expect(screen.queryByText("None on a spot in this building.")).toBeNull();
  });

  it("goes on with what waits", () => {
    serveProduct();
    openPage("product/film", world);
    press("Choose spot");
    expect(now.page()).toBe("put");
    expect([...now.desk().picked]).toEqual(["w1"]);
  });

  it("brings some here from another building", () => {
    serveProduct();
    openPage("product/film", world);
    press("Bring some here from Hall 2");
    expect(now.page()).toBe("ship/film~b1");
    expect(new URLSearchParams(window.location.search).get("building")).toBe(
      "b2",
    );
  });

  it("offers to bring some only to who plans, from where some is free", () => {
    serveProduct();
    const { unmount } = openPage("product/film", world, {
      grants: LEAD.filter((code) => code !== "stock.plan"),
    });
    expect(screen.getByText("Hall 2")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Bring some/ })).toBeNull();
    unmount();
    serveProduct({ buildings: [] });
    openPage("product/film", world);
    expect(screen.queryByRole("button", { name: /^Bring some/ })).toBeNull();
  });

  it("leads to a lot, or gives old goods one", async () => {
    const some = { pallets: 1, pieces: 40, since: 0 };
    serveProduct({
      settings: { ...product().settings, shelfLifeDays: 90 },
      lots: [
        { id: "l1", code: "SF-1", expiresOn: "2027-06-01", ...some },
        { id: null, code: "", expiresOn: null, ...some },
      ],
    });
    const { unmount } = openPage("product/film", world);
    expect(button(/^No lot/)).toHaveTextContent("No date");
    press(/^No lot/);
    // They may be of several lots, so nobody ticked any of them yet.
    await waitFor(() => expect(now.page()).toBe("setLot/film"));
    expect(now.desk().picked.size).toBe(0);
    unmount();
    openPage("product/film", world, { grants: [] });
    expect(screen.queryByRole("button", { name: /^No lot/ })).toBeNull();
    press(/^SF-1/);
    expect(now.page()).toBe("lot/l1");
  });

  it("shows nothing somebody may not do", () => {
    serveProduct();
    openPage("product/film", world, { grants: [], locale: "th" });
    expect(screen.getAllByText("พร้อมส่ง")).toHaveLength(2);
    for (const name of [
      "ส่งของออก",
      "ขอสั่งเพิ่ม",
      "ตั้งค่าสต็อก",
      "เลือกช่อง",
    ])
      expect(screen.queryByRole("button", { name })).toBeNull();
  });
});

describe("the minimum of a product", () => {
  it("is set with a level to order up to", async () => {
    serveProduct();
    const save = command(stockProductRefs.setMinimum);
    openPage("minimum/film");
    type("Order up to (optional)", "100");
    expect(
      screen.getByText("This is below the minimum of 200 rolls."),
    ).toBeVisible();
    press("Save minimum");
    expect(save).not.toHaveBeenCalled();
    type("Order up to (optional)", "500");
    press("Save minimum");
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        warehouseId: "w1",
        buildingId: "b1",
        productId: "film",
        least: 200,
        orderUpTo: 500,
      }),
    );
  });

  it("is removed", async () => {
    serveProduct();
    const save = command(stockProductRefs.setMinimum);
    openPage("minimum/film");
    press("Remove minimum");
    await waitFor(() =>
      expect(save.mock.calls[0]![0]).toMatchObject({ least: null }),
    );
    await waitFor(() =>
      expect(now.message()).toBe("Minimum stock of Stretch film removed"),
    );
  });
});

describe("the stock settings of a product", () => {
  it("take part of a unit on a pallet, but not zero", async () => {
    serveProduct();
    const save = command(stockProductRefs.save);
    openPage("productSettings/film");
    type("Pieces on a full pallet", "0");
    press("Save settings");
    expect(screen.getByText("Enter a number")).toBeVisible();
    expect(save).not.toHaveBeenCalled();
    type("Pieces on a full pallet", "0.5");
    press("Save settings");
    await waitFor(() =>
      expect(save.mock.calls[0]![0]).toMatchObject({ piecesPerPallet: 0.5 }),
    );
  });

  it("sends only what changed", async () => {
    serveProduct();
    const save = command(stockProductRefs.save);
    openPage("productSettings/film");
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Has a best-before date/ }),
    );
    type("Usually keeps for", "200");
    press("Save settings");
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        warehouseId: "w1",
        buildingId: "b1",
        productId: "film",
        shelfLifeDays: 200,
      }),
    );
  });

  it("clears a size and changes the supplier and the cost", async () => {
    serveProduct();
    const save = command(stockProductRefs.save);
    openPage("productSettings/film");
    type("Width (m)", "");
    press("Save settings");
    expect(save).not.toHaveBeenCalled();
    type("Depth (m)", "");
    type("Height (m)", "");
    type("Usual supplier (optional)", "Doi Tea");
    type("Usual cost of a piece", "9.5");
    press("Save settings");
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0]).toEqual({
      warehouseId: "w1",
      buildingId: "b1",
      productId: "film",
      size: null,
      supplierName: "Doi Tea",
      unitCost: 9.5,
    });
  });

  it("hides the cost the server left out, and links to the product", () => {
    const { unitCost: _, ...settings } = product().settings;
    serveProduct({ settings });
    openPage("productSettings/film");
    expect(screen.queryByLabelText("Usual cost of a piece")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Open the product" }),
    ).toHaveAttribute("href", "/finished-goods/products/film");
  });

  it("leaves cleanly on save after an edit is changed back", async () => {
    serveProduct();
    const save = command(stockProductRefs.save);
    openPage("productSettings/film");
    type("Pieces on a full pallet", "50");
    type("Pieces on a full pallet", "40");
    press("Save settings");
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });
});

describe("one lot", () => {
  it("shows its facts, spots and other buildings", () => {
    serveLot({ expiresOn: "2027-01-20" });
    openPage("lot/l1", { standing: [on("A1", teaPallet("t1"))] });
    expect(
      screen.getByText("Expires in 10 days. Ship this lot first."),
    ).toBeVisible();
    expect(screen.getByText("240 boxes")).toBeVisible();
    expect(screen.getByRole("button", { name: /^A1/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Hall 2/ })).toBeVisible();
    expect(now.layer().filter?.places).toEqual(new Set(["A1"]));
    press("Hold this lot");
    expect(now.page()).toBe("hold/l1/lot");
  });

  it("ends the hold here", async () => {
    serveLot({
      pallets: [lotPallet("t1", { hold: "DAMAGED" }), lotPallet("t2")],
    });
    const hold = command(lotRefs.hold);
    openPage("lot/l1");
    expect(screen.getByText("1 pallet here is on hold.")).toBeVisible();
    press("End hold");
    await waitFor(() =>
      expect(hold).toHaveBeenCalledWith({
        warehouseId: "w1",
        lotId: "l1",
        buildingId: "b1",
        on: false,
        reason: "",
      }),
    );
    expect(now.page()).toBe("lot/l1");
  });

  it("is corrected with what changes in view", async () => {
    serveLot();
    const save = command(lotRefs.save);
    openPage("lotEdit/l1");
    press("Correct lot");
    expect(screen.getByText("Nothing changed yet.")).toBeVisible();
    type("Best before", "2026-11-01");
    expect(
      screen.getByText("The date is before the lot arrived on Dec 1, 2026."),
    ).toBeVisible();
    type("Best before", "2027-07-01");
    fireEvent.click(screen.getByRole("radio", { name: "Typed wrong" }));
    expect(
      within(screen.getByRole("list", { name: "What changes" })).getByText(
        /Jul/,
      ),
    ).toBeVisible();
    press("Correct lot");
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        warehouseId: "w1",
        lotId: "l1",
        buildingId: "b1",
        expiresOn: "2027-07-01",
        reason: "TYPED_WRONG",
      }),
    );
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("changes the date of a large lot in parts", async () => {
    serveLot({
      pallets: Array.from({ length: 61 }, (_, i) => lotPallet(`t${i}`)),
    });
    const save = command(lotRefs.save);
    openPage("lotEdit/l1");
    type("Best before", "2027-07-01");
    fireEvent.click(screen.getByRole("radio", { name: "Typed wrong" }));
    press("Correct lot");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
  });

  it("goes on with pallets that did not get the date yet", async () => {
    serveLot({
      pallets: [
        lotPallet("t1"),
        lotPallet("t2", { expiresOn: "2027-05-01" }),
        lotPallet("t3", { expiresOn: null }),
      ],
    });
    const save = command(lotRefs.save);
    openPage("lot/l1");
    expect(
      screen.getByText(/^2 pallets have another date than the lot/),
    ).toBeVisible();
    act(() => now.desk().open({ at: "lotEdit", id: "l1" }));
    expect(screen.getByText(/^2 pallets do not have the date/)).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "Typed wrong" }));
    press("Correct lot");
    await waitFor(() => expect(now.page()).toBe("lot/l1"));
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]![0]).not.toHaveProperty("expiresOn");
  });
});

describe("expired lots", () => {
  const world = {
    standing: [
      on("A1", teaPallet("e1", { expires: "2027-01-01" })),
      on("A2", teaPallet("ok")),
    ],
  };
  const lots = () =>
    query(lotRefs.ids, () =>
      answer([{ id: "l1", code: "GT-1", productId: "tea" }]),
    );

  it("are written off after a question", async () => {
    lots();
    const out = command(palletRefs.takeOut);
    openPage("expired", world);
    expect(now.layer().filter?.pallets).toEqual(new Set(["e1"]));
    expect(button("Write off")).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /Green tea/ }));
    press("Write off 1 pallet");
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Write off 100 boxes?")).toBeVisible();
    expect(out).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Write off" }));
    await waitFor(() =>
      expect(out).toHaveBeenCalledWith({
        warehouseId: "w1",
        buildingId: "b1",
        palletIds: ["e1"],
        reason: "EXPIRED",
      }),
    );
  });

  it("takes stacks down from the top, also in several parts", async () => {
    lots();
    const out = command(palletRefs.takeOut);
    const spots = Array.from({ length: 35 }, (_, i) => `S${i + 1}`);
    openPage("expired", {
      places: spots.map((code) => place(code)),
      standing: spots.flatMap((code) =>
        ["low", "top"].map((level, l) =>
          on(code, teaPallet(`${level}-${code}`, { expires: "2027-01-01" }), {
            seat: { c: 0, l },
          }),
        ),
      ),
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Green tea/ }));
    press("Write off 70 pallets");
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Write off",
      }),
    );
    await waitFor(() => expect(out).toHaveBeenCalledTimes(2));
    const [first] = out.mock.calls[0]! as unknown as [
      { palletIds: readonly string[] },
    ];
    expect(first.palletIds).toHaveLength(50);
    // Every upper pallet leaves before any that carried one.
    expect(first.palletIds.slice(0, 35).every((id) => /^top/.test(id))).toBe(
      true,
    );
  });

  it("say nothing before all pallets are read", () => {
    lots();
    openPage("expired", { ...world, loading: "stock" });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(now.layer().filter).toBeUndefined();
    now.change({ loading: "unplaced" });
    expect(screen.queryByText("Nothing has expired")).toBeNull();
    now.change({});
    expect(screen.getByText("Nothing has expired")).toBeVisible();
  });

  it("say why the server refused", async () => {
    lots();
    command(
      palletRefs.takeOut,
      refusal("PLACE_BEING_COUNTED", { place: "A1" }),
    );
    openPage("expired", world);
    fireEvent.click(screen.getByRole("checkbox", { name: /Green tea/ }));
    press("Write off 1 pallet");
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Write off",
      }),
    );
    expect(await screen.findByText(/A1 is being counted/)).toBeVisible();
  });

  it("wait while a pallet is booked, and lead to the date", () => {
    lots();
    openPage("expired", {
      standing: [
        on("A1", teaPallet("e1", { expires: "2027-01-01", shipmentId: "s1" })),
      ],
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Green tea/ }));
    expect(screen.getByText(/1 pallet is booked, reserved/)).toBeVisible();
    expect(button("Write off 1 pallet")).toBeDisabled();
    press("Correct the date of lot GT-1");
    expect(now.page()).toBe("lotEdit/l1");
  });

  it("say when there are none, and leave deciding to a lead", () => {
    lots();
    const { unmount } = openPage("expired", {}, { locale: "th" });
    expect(screen.getByText("ไม่มีของหมดอายุ")).toBeVisible();
    unmount();
    openPage("expired", world, {
      grants: LEAD.filter((code) => code !== "stock.approve"),
    });
    expect(screen.queryByRole("button", { name: /Write off/ })).toBeNull();
    expect(screen.getByRole("checkbox", { name: /Green tea/ })).toBeDisabled();
  });
});
