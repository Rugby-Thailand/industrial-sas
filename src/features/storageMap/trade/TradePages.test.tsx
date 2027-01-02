import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  deliveryRefs,
  returnRefs,
  shipmentRefs,
  transferRefs,
} from "@/lib/convex/stockApi";
import {
  booked,
  changeWorld,
  command,
  deny,
  dispatch,
  EVERYTHING,
  FILM,
  now,
  openPage,
  refusal,
  serve,
  setUpTrade,
  shipment,
  TODAY,
  transfer,
} from "../testing/trade";

setUpTrade();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const SHORT = [{ product: FILM, unit: "PALLETS", quantity: 1 }] as never;
const delivery = (over: object = {}) => ({
  id: "v1",
  number: "D-000501",
  status: "EXPECTED",
  supplierName: "Thai Film",
  reference: "PO-9",
  expectedOn: "2027-01-08",
  late: true,
  note: null,
  closedReason: null,
  cameAt: null,
  by: { id: "u1", name: "Somchai" },
  lines: [{ product: FILM, quantity: 80, received: 40, due: 40 }],
  ...over,
});
function serveAll() {
  const { pallets, ...rest } = shipment();
  serve(shipmentRefs.get, shipment());
  serve(shipmentRefs.list, {
    items: [
      {
        ...rest,
        pallets: pallets.length,
        short: SHORT,
        waiting: 1,
        parts: [],
      },
    ],
    more: false,
  });
  serve(shipmentRefs.pick, { pallets: [booked("3", "A2")], short: [] });
  serve(shipmentRefs.dispatch, dispatch());
  serve(shipmentRefs.sent, {
    items: [{ ...dispatch(), pallets: 2, returned: 30 }],
    cursor: null,
  });
  serve(transferRefs.coming, { items: [transfer()] });
  serve(transferRefs.leaving, { items: [transfer()] });
  serve(returnRefs.returnable, { items: [dispatch()], cursor: null });
  serve(deliveryRefs.list, ({ closed }) => ({
    items: closed
      ? [
          delivery({
            id: "v3",
            status: "DONE",
            late: false,
            cameAt: Date.parse("2027-01-08T03:00:00Z"),
          }),
        ]
      : [delivery(), delivery({ id: "v2", status: "REQUESTED", late: false })],
    more: false,
    cursor: null,
  }));
  serve(deliveryRefs.keptApart, {
    items: [
      {
        id: "k1",
        product: FILM,
        pieces: 12,
        supplierName: "Thai Film",
        reason: "MORE_THAN_ORDERED",
      },
    ],
  });
}

describe.each(["en", "th"] as const)("every page in %s", (locale) => {
  it.each([
    "io//in",
    "io//out",
    "ship",
    "ship/s1",
    "ship//film",
    "shipment/s1",
    "load/s1",
    "sent/d1",
    "comeBack",
    "comeBack/d1",
    "arrive/t1",
  ])("%s", (page) => {
    serveAll();
    const complain = vi.spyOn(console, "error");
    openPage(page, { locale });
    expect(screen.getAllByRole("heading").length).toBeGreaterThan(0);
    // A missing text or a wrong key is said there.
    expect(complain).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/StockTrade\.|undefined|NaN/);
  });

  it.each(["shipment/x", "load/x", "sent/x", "comeBack/x", "arrive/x"])(
    "%s that is not there, with a way back",
    (page) => {
      for (const query of [shipmentRefs.get, shipmentRefs.dispatch])
        serve(query, null);
      serve(transferRefs.coming, { items: [] });
      openPage(page, { locale });
      expect(
        screen.getByText(
          locale === "en"
            ? /not (here|on the way) any more/
            : /^(ไม่พบ|พาเลทชุดนี้)/,
        ),
      ).toBeVisible();
      fireEvent.click(button(locale === "en" ? "Back" : /กลับ/));
    },
  );
});

describe("in and out", () => {
  it("opens and receives a delivery", () => {
    serveAll();
    openPage("io//in");
    expect(screen.getByText("2 days late")).toBeVisible();
    fireEvent.click(button("Receive the delivery from Thai Film"));
    expect(now.page()).toBe("b1/receive/v1");
  });

  it("leads to the jobs on pallets, to packing and to loading", () => {
    serveAll();
    const links = () =>
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]);
    const { unmount } = openPage("io//out");
    expect(links()).toEqual([
      ["Pallet jobs", expect.stringContaining("/storage-map/jobs")],
      ["Pack", expect.stringContaining("/storage-map/pack")],
      ["Load a truck", expect.stringContaining("/storage-map/load")],
    ]);
    unmount();
    // Who only looks has nothing to pack or to load.
    openPage("io//in", { rights: [] });
    expect(links()).toHaveLength(1);
  });

  it("shows a truck that is filled without a plan for what it is", () => {
    serveAll();
    serve(shipmentRefs.get, shipment({ status: "LOADING", lines: [] }));
    for (const page of ["shipment/s1", "load/s1", "ship/s1"]) {
      const { unmount } = openPage(page);
      expect(
        screen.getByText("This truck is being filled now, without a plan."),
      ).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Go on loading" }),
      ).toHaveAttribute("href", expect.stringContaining("load?truck=s1"));
      expect(screen.queryByRole("button", { name: /Load|Send|leaves/ })).toBe(
        null,
      );
      unmount();
    }
  });

  it("orders or cancels a request", async () => {
    serveAll();
    const cancel = command(deliveryRefs.cancel);
    openPage("io//in");
    fireEvent.click(button("Cancel the request for 80 rolls of Stretch film"));
    await waitFor(() =>
      expect(cancel).toHaveBeenCalledWith({
        warehouseId: "w1",
        deliveryId: "v2",
      }),
    );
    await waitFor(() =>
      expect(now.message()).toBe("Request D-000501 cancelled"),
    );
    fireEvent.click(button("Ordered: 80 rolls of Stretch film"));
    await waitFor(() => expect(now.page()).toBe("b1/expect/v2"));
  });

  it("opens what another building sent", () => {
    serveAll();
    openPage("io//in");
    fireEvent.click(button(/^From our other building.*Hall 2/));
    expect(now.page()).toBe("b1/arrive/t1");
  });

  it("takes in all that another building sent with one press", async () => {
    serveAll();
    const arrive = command(transferRefs.arrive);
    const { unmount } = openPage("io//in");
    fireEvent.click(button("All 2 pallets from Hall 2 arrived"));
    await waitFor(() =>
      expect(arrive.mock.calls[0]?.[0]).toMatchObject({
        transferId: "t1",
        lost: false,
      }),
    );
    await waitFor(() =>
      expect(now.message()).toBe("2 pallets arrived from Hall 2"),
    );
    expect(now.page()).toBe("b1/io/in");
    unmount();
    // Labels are scanned: the page takes them one by one.
    openPage("io//in", { world: { rules: { scanLabels: true } } });
    fireEvent.click(button("All 2 pallets from Hall 2 arrived"));
    expect(now.page()).toBe("b1/arrive/t1");
    expect(arrive).toHaveBeenCalledOnce();
  });

  it("starts a shipment without what was ticked for something else", () => {
    serveAll();
    openPage("io//out", { picked: ["3"] });
    expect(now.desk().picked.size).toBe(1);
    fireEvent.click(button("Ship out"));
    expect(now.page()).toBe("b1/ship");
    expect(now.desk().picked.size).toBe(0);
  });

  it("adds what came in to a short shipment", async () => {
    serveAll();
    const fill = command(shipmentRefs.fill);
    openPage("io//out");
    expect(screen.getByText("Short: 1 pallet of Stretch film")).toBeVisible();
    fireEvent.click(button("Add what came in for Baan Coffee"));
    await waitFor(() =>
      expect(fill).toHaveBeenCalledWith({
        warehouseId: "w1",
        shipmentId: "s1",
      }),
    );
    await waitFor(() =>
      expect(now.message()).toBe("Added what came in for Baan Coffee"),
    );
  });

  it("only shows it to somebody without rights", () => {
    serveAll();
    openPage("io//out", { rights: [] });
    expect(screen.getAllByText("Baan Coffee")[0]).toBeVisible();
    for (const name of ["Ship out", /^Load for/, /^Add what came in/])
      expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("waits before saying empty, shows ready lists, and reports more or denial", async () => {
    serve(deliveryRefs.list, { items: [], more: false, cursor: null });
    serve(deliveryRefs.keptApart, { items: [], more: false });
    const { unmount } = openPage("io//in");
    expect(screen.queryByText("Nothing is expected.")).toBeNull();
    // Ready deliveries show without waiting for transfers.
    serve(deliveryRefs.list, {
      items: [delivery()],
      more: false,
      cursor: null,
    });
    expect(screen.getByText("Thai Film")).toBeVisible();
    serve(transferRefs.coming, { items: [transfer()], more: true });
    expect(screen.getByText(/The first 2 are shown/)).toBeVisible();
    unmount();

    serve(deliveryRefs.list, { items: [], more: false, cursor: null });
    serve(deliveryRefs.keptApart, { items: [], more: false });
    deny(transferRefs.coming, "req-coming");
    const denied = openPage("io//in");
    expect(screen.getByText(/req-coming/)).toBeVisible();
    expect(screen.queryByText("Nothing is expected.")).toBeNull();
    denied.unmount();

    serve(shipmentRefs.list, { items: [], more: false });
    serve(shipmentRefs.sent, { items: [], cursor: null });
    const out = openPage("io//out");
    expect(screen.queryByText("No shipments are planned.")).toBeNull();
    serve(transferRefs.leaving, { items: [transfer()], more: true });
    expect(screen.getByText(/The first 1 is shown/)).toBeVisible();
    out.unmount();
  });
});

describe("one shipment", () => {
  it("does not say that a pallet stands nowhere before the stock is here", () => {
    serve(shipmentRefs.get, shipment({ pallets: [booked("3", "")] }));
    openPage("shipment/s1", { world: { coming: ["3"] } });
    expect(screen.getByText("Loading the stock…")).toBeVisible();
    expect(screen.queryByText("Not on a spot")).toBeNull();
    changeWorld({});
    expect(screen.getByText("Not on a spot")).toBeVisible();
  });

  it("is cancelled after a question, and goes back to the list", async () => {
    serveAll();
    const cancel = command(shipmentRefs.cancel, () => {
      serve(shipmentRefs.get, shipment({ status: "CANCELLED", pallets: [] }));
      return {
        ok: true,
        requestId: "r",
        value: { written: true, documentId: "s1" },
      };
    });
    openPage("shipment/s1");
    fireEvent.click(button("Cancel this shipment"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel shipment" }),
    );
    await waitFor(() => expect(now.page()).toBe("b1/todo"));
    expect(cancel).toHaveBeenCalledWith({
      warehouseId: "w1",
      shipmentId: "s1",
    });
    expect(now.message()).toBe("Shipment cancelled: Baan Coffee");
  });

  it("prints the pick list and the delivery note, and opens labels", async () => {
    serveAll();
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { ready: Promise.resolve() },
    });
    openPage("shipment/s1");
    fireEvent.click(button("Pick list"));
    const paper = () => document.querySelector("[data-print-root]");
    expect(paper()).toHaveTextContent(
      /A1.*P-000002.*A2.*P-000003|A2.*P-000003.*A1.*P-000002/,
    );
    await waitFor(() => expect(print).toHaveBeenCalled());
    fireEvent(window, new Event("afterprint"));
    await waitFor(() => expect(paper()).toBeNull());
    fireEvent.click(button("Delivery note"));
    expect(paper()).toHaveTextContent("Siam Industrial");
    expect(paper()).toHaveTextContent("January 10, 2027");
    expect(paper()).toHaveTextContent("Handed over by");
    fireEvent(window, new Event("afterprint"));
    fireEvent.click(button("Labels"));
    expect(now.page()).toBe("b1/labels/pallets");
    expect([...now.desk().picked]).toEqual(["3", "2"]);
  });

  it("leaves a truck with stops to the page where it is loaded", () => {
    const stops = { hasStops: true, pallets: [], lines: [] };
    serve(shipmentRefs.get, shipment(stops));
    const { unmount } = openPage("shipment/s1");
    expect(
      screen.getByText("This truck is planned with its stops"),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Open it" })).toHaveAttribute(
      "href",
      "/storage-map/load?truck=s1",
    );
    // Nothing of a shipment that is planned on the map.
    for (const name of [/^Load/, /^Change/, /^Cancel/])
      expect(screen.queryByRole("button", { name })).toBeNull();
    unmount();
    for (const page of ["load/s1", "ship/s1"]) {
      const { unmount: close } = openPage(page);
      expect(screen.getByRole("link", { name: "Open it" })).toBeVisible();
      close();
    }
  });

  it("is opened in the building it leaves from", () => {
    serve(shipmentRefs.get, shipment({ buildingId: "b2" } as never));
    openPage("shipment/s1");
    expect(screen.getByText("This shipment leaves from Hall 2.")).toBeVisible();
    fireEvent.click(button("Open it there"));
    expect(now.page()).toBe("b2/shipment/s1");
  });
});

describe("what left", () => {
  it("is shipped again from the building it left", () => {
    serveAll();
    serve(
      shipmentRefs.dispatch,
      dispatch({ building: { id: "b2", name: "Hall 2" } } as never),
    );
    openPage("sent/d1");
    expect(screen.getByText(/30 rolls came back/)).toBeVisible();
    fireEvent.click(button("Ship again, the same"));
    expect(now.page()).toBe("b2/ship/again~d1");
  });

  it("says what arrived, and leads to where that is said", () => {
    serveAll();
    const { pallets, by, sentAt } = dispatch();
    serve(
      shipmentRefs.dispatch,
      dispatch({
        said: {
          ...{ at: sentAt, by, pieces: 70, pallets: 2 },
          ...{ missing: 10, back: 0 },
        },
        pallets: [pallets[0]!, { ...pallets[1]!, returned: 0, missing: 10 }],
      } as never),
    );
    openPage("sent/d1");
    expect(screen.getByText("Arrived: 70 pieces")).toBeVisible();
    expect(
      screen.getAllByText(/10 (rolls|pieces) did not arrive/),
    ).toHaveLength(2);
    expect(
      screen.getByRole("link", { name: "What arrived at the customer" }),
    ).toHaveAttribute("href", "/storage-map/arrive?sending=d1");
  });

  it("does not speak of an arrival that nobody asks for", () => {
    serveAll();
    openPage("sent/d1");
    expect(screen.queryByRole("link", { name: /arrived/ })).toBeNull();
    expect(screen.queryByText(/Arrived/)).toBeNull();
  });

  it("comes back with all that arrived, unless somebody types more", () => {
    serveAll();
    const [first, second] = dispatch().pallets;
    serve(
      shipmentRefs.dispatch,
      dispatch({ pallets: [first!, { ...second!, returned: 0, missing: 10 }] }),
    );
    openPage("comeBack/d1");
    fireEvent.click(screen.getByRole("checkbox", { name: /^P-000009/ }));
    const amount = screen.getByRole("textbox", { name: "How many came back" });
    expect(amount).toHaveValue("30");
    // The missing ones can turn up as well.
    fireEvent.change(amount, { target: { value: "40" } });
    expect(button("Take back 40 rolls")).toBeEnabled();
  });

  it("comes back in part, on hold, with a reason", async () => {
    serveAll();
    const back = command(returnRefs.comeBack);
    openPage("comeBack/d1");
    fireEvent.click(button("Take back"));
    expect(screen.getByText("Tick what came back.")).toBeVisible();
    expect(screen.getByText("Choose why.")).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: /^P-000009/ }));
    const amount = screen.getByRole("textbox", { name: "How many came back" });
    expect(amount).toHaveValue("10");
    fireEvent.change(amount, { target: { value: "11" } });
    expect(
      screen.getByText("At most 10 rolls can still come back."),
    ).toBeVisible();
    fireEvent.change(amount, { target: { value: "0" } });
    expect(screen.getByText("Enter how many.")).toBeVisible();
    fireEvent.change(amount, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("radio", { name: "Damaged" }));
    fireEvent.click(button("Take back 4 rolls"));
    await waitFor(() => expect(now.page()).toBe("b1/todo"));
    expect(back).toHaveBeenCalledWith({
      warehouseId: "w1",
      dispatchId: "d1",
      lines: [{ palletId: "9", pieces: 4 }],
      reason: "DAMAGED",
      hold: true,
    });
    expect(now.message()).toBe("4 rolls came back from Baan Coffee");
  });

  it("leaves out what somebody else took back meanwhile", async () => {
    const [first, second] = dispatch().pallets;
    serve(shipmentRefs.dispatch, dispatch());
    const back = command(returnRefs.comeBack);
    openPage("comeBack/d1");
    for (const name of [/^P-000008/, /^P-000009/])
      fireEvent.click(screen.getByRole("checkbox", { name }));
    fireEvent.click(screen.getByRole("radio", { name: "Damaged" }));
    expect(button("Take back 50 rolls")).toBeVisible();
    serve(
      shipmentRefs.dispatch,
      dispatch({
        pallets: [first, { ...second, returned: second!.pieces }],
      } as never),
    );
    expect(screen.getByText(/One pallet you ticked came back/)).toBeVisible();
    fireEvent.click(button("Take back 40 rolls"));
    await waitFor(() => expect(back).toHaveBeenCalledTimes(1));
    expect(back.mock.lastCall![0]).toMatchObject({
      lines: [{ palletId: "8", pieces: 40 }],
    });
  });

  it("comes back in parts of a unit, down to the last half", async () => {
    serve(
      shipmentRefs.dispatch,
      dispatch({
        pallets: [
          { ...dispatch().pallets[0]!, pieces: 2.5 },
          { ...dispatch().pallets[1]!, pieces: 40, returned: 39.5 },
        ],
      }),
    );
    const back = command(returnRefs.comeBack);
    openPage("comeBack/d1");
    const amounts = () =>
      screen.getAllByRole("textbox", { name: "How many came back" });
    fireEvent.click(screen.getByRole("checkbox", { name: /^P-000008/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /^P-000009/ }));
    expect(amounts()[1]).toHaveValue("0.5");
    fireEvent.change(amounts()[0]!, { target: { value: "0.125" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Damaged" }));
    fireEvent.click(button("Take back 0.625 rolls"));
    await waitFor(() =>
      expect(back.mock.calls[0]?.[0]).toMatchObject({
        lines: [
          { palletId: "8", pieces: 0.125 },
          { palletId: "9", pieces: 0.5 },
        ],
      }),
    );
  });

  it("comes back in whole pieces when it is counted", () => {
    const [first] = dispatch().pallets;
    const cups = { ...first!.product, name: "Paper cups", unit: "PCS" };
    serve(
      shipmentRefs.dispatch,
      dispatch({ pallets: [{ ...first!, product: cups }] }),
    );
    const back = command(returnRefs.comeBack);
    openPage("comeBack/d1");
    fireEvent.click(screen.getByRole("checkbox", { name: /^P-000008/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Damaged" }));
    const amount = screen.getByRole("textbox", { name: "How many came back" });
    fireEvent.change(amount, { target: { value: "0.5" } });
    fireEvent.blur(amount);
    expect(amount).toBeInvalid();
    fireEvent.click(button("Take back"));
    expect(back).not.toHaveBeenCalled();
  });

  it("finds the shipment that something came back from", async () => {
    serveAll();
    const asked = vi.fn();
    serve(returnRefs.returnable, (args) => {
      asked(args);
      return { items: [dispatch()], cursor: null };
    });
    openPage("comeBack");
    fireEvent.change(
      screen.getByRole("searchbox", {
        name: "Customer, delivery note, pallet or lot",
      }),
      { target: { value: "baan" } },
    );
    await waitFor(() =>
      expect(asked).toHaveBeenCalledWith(
        expect.objectContaining({ text: "baan", today: TODAY }),
      ),
    );
    fireEvent.click(button(/^Baan Coffee/));
    expect(now.page()).toBe("b1/comeBack/d1");
  });
});

describe("pallets from another building", () => {
  const scan = (text: string) => {
    const field = screen.getByRole("textbox", { name: /^Scan each pallet/ });
    fireEvent.change(field, { target: { value: text } });
    fireEvent.keyDown(field, { key: "Enter" });
  };

  it("all arrive with one press", async () => {
    serveAll();
    const arrive = command(transferRefs.arrive, () => {
      serve(transferRefs.coming, { items: [] });
      return {
        ok: true,
        requestId: "r",
        value: { written: true, documentId: "t1" },
      };
    });
    openPage("arrive/t1");
    fireEvent.click(button("2 pallets arrived"));
    await waitFor(() => expect(now.page()).toBe("b1/todo"));
    expect(arrive).toHaveBeenCalledWith({
      warehouseId: "w1",
      transferId: "t1",
      palletIds: ["6", "7"],
      lost: false,
    });
    expect(now.message()).toBe("2 pallets arrived from Hall 2");
  });

  it("are scanned one by one, and what is missing was lost", async () => {
    serveAll();
    const arrive = command(transferRefs.arrive);
    openPage("arrive/t1");
    scan("P-000003");
    expect(screen.getByText("P-000003 is not in this delivery.")).toBeVisible();
    scan("P-000006");
    expect(screen.getByText("P-000006 is here, 1 of 2")).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: /^Lost on the way/ }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "What happened (optional)" }),
      { target: { value: "Fell off" } },
    );
    fireEvent.click(button("1 pallet arrived"));
    await waitFor(() =>
      expect(arrive).toHaveBeenCalledWith({
        warehouseId: "w1",
        transferId: "t1",
        palletIds: ["6"],
        lost: true,
        reason: "Fell off",
      }),
    );
  });

  it("stay on the way when somebody may not write them off", async () => {
    serveAll();
    const arrive = command(transferRefs.arrive);
    openPage("arrive/t1", { rights: ["stock.goods.handle"] });
    scan("P-000006");
    expect(screen.getByText("1 pallet is not there")).toBeVisible();
    expect(screen.getByText("They stay listed under Coming in.")).toBeVisible();
    expect(screen.queryByRole("radio")).toBeNull();
    fireEvent.click(button("1 pallet arrived"));
    await waitFor(() =>
      expect(arrive).toHaveBeenCalledWith(
        expect.objectContaining({ palletIds: ["6"], lost: false }),
      ),
    );
  });

  it("are ticked by a hand scanner, wherever the focus is", () => {
    serveAll();
    openPage("arrive/t1");
    const read = (code: string) => act(() => void now.layer().onCode!(code));
    read("ISAS:PALLET:1:6");
    expect(now.message()).toBe("P-000006 is here, 1 of 2");
    expect(now.page()).toBe("b1/arrive/t1");
    read("ISAS:PALLET:1:9");
    expect(now.message()).toMatch(/is not in this delivery/);
    expect(button("1 pallet arrived")).toBeEnabled();
  });

  it("say why it was refused, and keep what was ticked", async () => {
    serveAll();
    command(
      transferRefs.arrive,
      refusal("TRANSFER_ARRIVED", { number: "T-000021" }),
    );
    openPage("arrive/t1");
    fireEvent.click(screen.getByRole("checkbox", { name: /^P-000007/ }));
    fireEvent.click(button("1 pallet arrived"));
    expect(
      await screen.findByText("T-000021 has arrived already."),
    ).toBeVisible();
    expect(
      screen.getByRole("checkbox", { name: /^P-000007/ }),
    ).not.toBeChecked();
  });

  it("are not for somebody who may only look", () => {
    serveAll();
    openPage("arrive/t1", { rights: EVERYTHING.slice(0, 1) });
    expect(screen.queryByRole("button", { name: /arrived/ })).toBeNull();
  });
});
