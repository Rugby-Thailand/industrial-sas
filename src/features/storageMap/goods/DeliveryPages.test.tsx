import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseOption } from "@tests/fixtures/select-control";
import { describe, expect, it } from "vitest";
import { deliveryRefs, stockProductRefs } from "@/lib/convex/stockApi";
import { api } from "../../../../convex/_generated/api";
import {
  answer,
  command,
  delivery,
  FILM,
  LEAD,
  now,
  on,
  openPage,
  pallet,
  product,
  query,
  refusal,
  setUpGoods,
  written,
} from "../testing/goods";

setUpGoods();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const serve = (over = {}) =>
  query(deliveryRefs.get, () => answer(delivery(over)));
const [film, tea] = delivery().lines;
const PARTLY = {
  lines: [{ ...film!, received: 40, refused: 5, due: 60 }, tea!],
  came: [
    {
      id: "c1",
      at: Date.parse("2027-01-08T03:00:00Z"),
      by: { id: "u1", name: "Nok" },
      deliveryNote: "DN-1",
      lines: [
        {
          product: FILM,
          lot: "SF-1",
          pieces: 40,
          pallets: 1,
          extra: 3,
          refused: 5,
          refusedReason: "WET",
        },
      ],
    },
  ],
};

describe("one delivery", () => {
  it("shows what came and what is still due", () => {
    serve(PARTLY);
    openPage("delivery/d1");
    expect(
      screen.getByText("40 of 100 rolls received · 5 refused"),
    ).toBeVisible();
    expect(screen.getByText("60 due")).toBeVisible();
    expect(
      screen.getByText(
        "Stretch film: 40 rolls · 1 pallet · Lot SF-1 · 3 rolls kept apart · 5 rolls refused: Wet",
      ),
    ).toBeVisible();
    press("Receive");
    expect(now.page()).toBe("receive/d1");
  });

  it("closes the rest with a reason, and Back returns to the delivery", async () => {
    serve(PARTLY);
    const close = command(deliveryRefs.closeRest);
    openPage("delivery/d1");
    press("Close the rest");
    expect(now.page()).toBe("delivery/d1/close");
    press("Close the rest");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose or type a reason.",
    );
    press("Back");
    await waitFor(() => expect(now.page()).toBe("delivery/d1"));
    press("Close the rest");
    type("Reason", "Sold out");
    press("Close the rest");
    await waitFor(() => expect(now.page()).toBe("delivery/d1"));
    expect(close).toHaveBeenCalledWith({
      warehouseId: "w1",
      deliveryId: "d1",
      reason: "Sold out",
    });
    await waitFor(() =>
      expect(now.message()).toBe(
        "The rest of delivery D-1 was closed: Sold out",
      ),
    );
  });

  it("cancels one that nothing came of, and says why not", async () => {
    serve();
    const cancel = command(
      deliveryRefs.cancel,
      refusal("SOMETHING_CAME", { number: "D-1" }),
    );
    openPage("delivery/d1");
    press("Cancel this delivery");
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Cancel delivery",
      }),
    );
    expect(
      await screen.findByText("Some of D-1 has come. Close the rest instead."),
    ).toBeVisible();
    expect(cancel).toHaveBeenCalledWith({
      warehouseId: "w1",
      deliveryId: "d1",
    });
  });

  it("goes back once it is cancelled, without another question", async () => {
    serve();
    // The live record often says it before the command answers.
    command(deliveryRefs.cancel).mockImplementation(() => {
      serve({ status: "CANCELLED" });
      return written();
    });
    openPage("delivery/d1");
    press("Cancel this delivery");
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Cancel delivery",
      }),
    );
    await waitFor(() => expect(now.page()).not.toMatch(/^delivery/));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(now.message()).toMatch(/cancelled/);
  });

  it("opens the building it goes to", () => {
    serve({ buildingId: "b2", building: { id: "b2", name: "Hall 2" } });
    openPage("delivery/d1");
    expect(screen.getByText("This delivery goes to Hall 2.")).toBeVisible();
  });

  it("only shows it to somebody who may look", () => {
    serve(PARTLY);
    openPage("delivery/d1", {}, { grants: [], locale: "th" });
    expect(screen.getByText("ของที่รับแล้ว")).toBeVisible();
    expect(screen.queryByRole("button", { name: "รับของ" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "ปิดส่วนที่เหลือ" }),
    ).toBeNull();
  });

  it("says when it is not there", () => {
    query(deliveryRefs.get, () => answer(null));
    openPage("delivery/d9");
    expect(
      screen.getByText("This delivery is not here any more"),
    ).toBeVisible();
  });
});

describe("expecting a delivery", () => {
  it("starts with a product and its supplier", async () => {
    const save = command(deliveryRefs.save);
    openPage("expect//tea");
    expect(screen.getByLabelText("From")).toHaveValue("Doi Tea");
    expect(screen.getByLabelText("Pieces")).toHaveValue("80");
    type("Pieces", "240");
    expect(screen.getByText("80 on a full pallet · 3 pallets")).toBeVisible();
    type("Order or job (optional)", " PO-3 ");
    press("Save delivery");
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        warehouseId: "w1",
        buildingId: "b1",
        asked: false,
        supplierName: "Doi Tea",
        expectedOn: "2027-01-11",
        reference: "PO-3",
        lines: [{ productId: "tea", quantity: 240 }],
      }),
    );
    await waitFor(() =>
      expect(now.message()).toBe("Delivery from Doi Tea expected: Tomorrow"),
    );
  });

  it("marks what is missing", () => {
    const save = command(deliveryRefs.save);
    openPage("expect");
    press("Save delivery");
    expect(screen.getByText("Enter who it comes from.")).toBeVisible();
    expect(screen.getByText("Choose a product")).toBeVisible();
    expect(save).not.toHaveBeenCalled();
  });

  it("links a supplier and an order of Purchasing", async () => {
    query(deliveryRefs.orders, () =>
      answer({
        items: [
          {
            id: "o1",
            number: "PO-77",
            supplierId: "s1",
            supplierName: "Doi Tea",
          },
        ],
        more: false,
      }),
    );
    query(api.procurement.orders.listEligibleSuppliers, () =>
      answer({
        items: [{ supplierId: "s1", name: "Doi Tea", currency: "THB" }],
        isDone: true,
      }),
    );
    const save = command(deliveryRefs.save);
    openPage(
      "expect//tea",
      {},
      { grants: [...LEAD, "procurement.sourcing.manage"] },
    );
    chooseOption("Purchase order (optional)", "PO-77 · Doi Tea");
    expect(
      screen.getByText("Linked to the supplier in Purchasing."),
    ).toBeVisible();
    press("Save delivery");
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0]).toMatchObject({
      supplierName: "Doi Tea",
      supplierId: "s1",
      purchaseOrderId: "o1",
    });
  });

  it("does not go below what came, and gives back the version", async () => {
    serve(PARTLY);
    const save = command(deliveryRefs.save);
    openPage("expect/d1");
    const [filmPieces] = screen.getAllByLabelText("Pieces");
    fireEvent.change(filmPieces!, { target: { value: "30" } });
    expect(
      screen.getByText(
        "40 rolls of Stretch film came already. It cannot be less.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Remove Stretch film" }),
    ).toBeNull();
    fireEvent.change(filmPieces!, { target: { value: "50" } });
    press("Remove Green tea");
    press("Save changes");
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0]).toMatchObject({
      deliveryId: "d1",
      rev: 7,
      asked: false,
      lines: [{ productId: "film", quantity: 50 }],
    });
  });

  it("offers the newest when somebody else changed it", async () => {
    serve();
    command(
      deliveryRefs.save,
      refusal("PLAN_CHANGED_MEANWHILE", { number: "D-1" }),
    );
    openPage("expect/d1");
    type("Order or job (optional)", "MINE");
    press("Save changes");
    expect(
      await screen.findByText(
        "Somebody changed D-1 just now. Look at it again before you save.",
      ),
    ).toBeVisible();
    press("Load the newest");
    expect(screen.getByLabelText("Order or job (optional)")).toHaveValue(
      "PO-9",
    );
  });

  it("orders a request, or keeps it one", async () => {
    serve({ status: "REQUESTED", supplierName: "" });
    const save = command(deliveryRefs.save);
    openPage("expect/d1");
    const [filmPieces] = screen.getAllByLabelText("Pieces");
    fireEvent.change(filmPieces!, { target: { value: "" } });
    press("Save request");
    expect(screen.getByText("Enter how many")).toBeVisible();
    expect(screen.queryByText("Enter who it comes from.")).toBeNull();
    expect(save).not.toHaveBeenCalled();
    press("Mark as ordered");
    expect(screen.getByText("Enter how many")).toBeVisible();
    expect(screen.getByText("Enter who it comes from.")).toBeVisible();
    fireEvent.change(filmPieces!, { target: { value: "100" } });
    press("Save request");
    expect(screen.queryByText("Enter who it comes from.")).toBeNull();
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0]).toMatchObject({
      asked: true,
      supplierName: "",
    });
  });
});

describe("goods kept apart", () => {
  const kept = {
    id: "k1",
    number: "H-1",
    product: FILM,
    pieces: 100,
    lot: "SF-1",
    supplierName: "Siam Film",
    reason: "MORE_THAN_ORDERED",
    deliveryId: "d1",
    at: Date.parse("2027-01-08T03:00:00Z"),
    by: { id: "u1", name: "Nok" },
  };
  const waits = (...items: unknown[]) =>
    query(deliveryRefs.keptApart, () => answer({ items, more: false }));

  it("keeps them as stock", async () => {
    waits(kept);
    const decide = command(deliveryRefs.decide);
    openPage("kept/k1");
    expect(screen.getByText("More than was ordered")).toBeVisible();
    press("Add to stock");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose one");
    fireEvent.click(screen.getByRole("radio", { name: /Keep it/ }));
    expect(screen.getByText("This makes 3 pallets.")).toBeVisible();
    press("Add to stock");
    await waitFor(() =>
      expect(decide).toHaveBeenCalledWith({
        warehouseId: "w1",
        keptId: "k1",
        keep: true,
        piecesPerPallet: 40,
      }),
    );
  });

  it("sends them back without a change of the stock", async () => {
    waits(kept);
    const decide = command(deliveryRefs.decide);
    openPage("kept/k1");
    fireEvent.click(screen.getByRole("radio", { name: /Send it back/ }));
    expect(screen.getByText(/were never in stock/)).toBeVisible();
    type("Driver or return number (optional)", "R-5");
    press("Mark as sent back");
    await waitFor(() =>
      expect(decide).toHaveBeenCalledWith({
        warehouseId: "w1",
        keptId: "k1",
        keep: false,
        reference: "R-5",
      }),
    );
    await waitFor(() =>
      expect(now.message()).toBe("100 rolls sent back to Siam Film, R-5"),
    );
  });

  it("says when somebody decided already", () => {
    waits();
    openPage("kept/k1");
    expect(
      screen.getByText("Somebody has decided about these goods already"),
    ).toBeVisible();
  });
});

describe("asking for more", () => {
  it("fills in what is wanted and sends a request", async () => {
    query(stockProductRefs.detail, () => answer(product()));
    const save = command(deliveryRefs.save);
    openPage("order/film");
    expect(screen.getByLabelText("Pieces")).toHaveValue("280");
    expect(screen.getByText("7 pallets")).toBeVisible();
    expect(screen.getByText("About 4 rolls a day")).toBeVisible();
    type("Note (optional)", "For May");
    press("Send request");
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        warehouseId: "w1",
        buildingId: "b1",
        asked: true,
        supplierName: "Siam Film",
        expectedOn: "2027-01-17",
        note: "For May",
        lines: [{ productId: "film", quantity: 280 }],
      }),
    );
    await waitFor(() =>
      expect(now.message()).toBe("Asked for 280 rolls of Stretch film"),
    );
  });

  it("asks for everything below its minimum", async () => {
    const minimum = (over: object) => ({
      product: FILM,
      least: 200,
      orderUpTo: null,
      coming: 0,
      perPallet: 40,
      supplierName: "Siam Film",
      ...over,
    });
    query(stockProductRefs.minimums, () =>
      answer({
        items: [
          minimum({}),
          minimum({ product: tea!.product, coming: 400 }),
          // There is enough of this one.
          minimum({ product: { ...FILM, productId: "salt" }, least: 40 }),
        ],
        more: false,
      }),
    );
    const ask = command(deliveryRefs.askAll);
    openPage("low", {
      standing: [
        on("A1", pallet("f", { pieces: 120 })),
        on("A2", pallet("s", { productId: "salt" })),
      ],
    });
    expect(screen.getByText(/^120 \/ 200 rolls/)).toBeVisible();
    expect(screen.getByText("Enough is coming")).toBeVisible();
    press("Ask for 1 product");
    await waitFor(() =>
      expect(ask).toHaveBeenCalledWith({
        warehouseId: "w1",
        buildingId: "b1",
        productIds: ["film"],
      }),
    );
    await waitFor(() =>
      expect(now.message()).toBe("Asked for 1 product below minimum"),
    );
    expect(now.page()).toBe("low");
    // The page can be left once the write is over.
    await waitFor(() => expect(button("Ask for 1 product")).toBeEnabled());
    press("Order Stretch film. Order 280 rolls, 7 pallets");
    expect(now.page()).toBe("order/film");
  });
});
