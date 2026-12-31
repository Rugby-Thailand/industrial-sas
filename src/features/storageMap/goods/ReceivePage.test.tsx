import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseOption } from "@tests/fixtures/select-control";
import { beforeEach, describe, expect, it } from "vitest";
import { deliveryRefs, lotRefs } from "@/lib/convex/stockApi";
import {
  answer,
  command,
  delivery,
  LEAD,
  now,
  openPage,
  pallet,
  query,
  refusal,
  setUpGoods,
  written,
} from "../testing/goods";

setUpGoods();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const product = (name: string | RegExp) => {
  const heading = screen.getByRole("region", { name });
  return within(heading);
};
const type = (
  scope: ReturnType<typeof product>,
  label: string,
  value: string,
) => fireEvent.change(scope.getByLabelText(label), { target: { value } });
const serve = (over = {}) =>
  query(deliveryRefs.get, () => answer(delivery(over)));

describe("receiving a delivery", () => {
  beforeEach(() => {
    serve();
    query(lotRefs.check, () => answer(null));
  });

  it("has what is due filled in, and goes on to the spots", async () => {
    const receive = command(
      deliveryRefs.receive,
      written({ palletIds: ["n1", "n2"] }),
    );
    openPage("receive/d1");
    const film = product("Stretch film");
    const dial = film.getByRole("slider", { name: "Pieces · Stretch film" });
    fireEvent.change(dial, { target: { value: "65" } });
    expect(film.getByLabelText("Pieces")).toHaveValue("65");
    fireEvent.change(dial, { target: { value: "100" } });
    expect(film.getByLabelText("Pieces")).toHaveValue("100");
    expect(film.getByText("3 pallets, the last with 20 rolls.")).toBeVisible();
    expect(film.queryByLabelText("Best before")).toBeNull();
    press("Receive and find spots");
    await waitFor(() => expect(now.page()).toBe("batch"));
    expect(receive).toHaveBeenCalledWith({
      warehouseId: "w1",
      deliveryId: "d1",
      lines: [
        { productId: "film", pieces: 100, piecesPerPallet: 40, lot: "SF-1" },
        {
          productId: "tea",
          pieces: 160,
          piecesPerPallet: 80,
          lot: "GT-1",
          expiresOn: "2027-11-06",
        },
      ],
    });
    await waitFor(() =>
      expect(now.message()).toBe(
        "Received from Doi Tea: 5 pallets, 260 pcs, PO-9",
      ),
    );
    now.change({ waiting: [pallet("n1"), pallet("n2")] });
    expect([...now.desk().picked]).toEqual(["n1", "n2"]);
  });

  it("takes refused pieces off, and asks why", async () => {
    const receive = command(deliveryRefs.receive);
    openPage("receive/d1");
    press("Refuse some of Stretch film");
    const film = product("Stretch film");
    type(film, "Refused", "30");
    expect(film.getByLabelText("Pieces")).toHaveValue("70");
    press("Receive");
    expect(
      await screen.findByText("Say why Stretch film was refused."),
    ).toBeVisible();
    expect(receive).not.toHaveBeenCalled();
    chooseOption("Why", "Wet");
    fireEvent.click(screen.getByRole("checkbox", { name: /Green tea/ }));
    press("Receive");
    await waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive.mock.calls[0]![0].lines).toEqual([
      {
        productId: "film",
        pieces: 70,
        piecesPerPallet: 40,
        lot: "SF-1",
        refused: 30,
        refusedReason: "WET",
      },
    ]);
  });

  it("takes refused pieces off after the slider went away and back", async () => {
    const receive = command(deliveryRefs.receive);
    openPage("receive/d1");
    const film = product("Stretch film");
    const dial = film.getByRole("slider", { name: "Pieces · Stretch film" });
    fireEvent.change(dial, { target: { value: "90" } });
    fireEvent.change(dial, { target: { value: "100" } });
    press("Refuse some of Stretch film");
    type(film, "Refused", "30");
    expect(film.getByLabelText("Pieces")).toHaveValue("70");
    chooseOption("Why", "Wet");
    fireEvent.click(screen.getByRole("checkbox", { name: /Green tea/ }));
    press("Receive");
    await waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive.mock.calls[0]![0].lines).toEqual([
      expect.objectContaining({ pieces: 70, refused: 30 }),
    ]);
  });

  it("says what is kept apart and what stays due", () => {
    openPage("receive/d1", { rules: { overReceivePercent: 0 } });
    const film = product("Stretch film");
    type(film, "Pieces", "110");
    expect(
      film.getByText(
        "10 rolls more than due: kept apart until somebody decides.",
      ),
    ).toBeVisible();
    type(film, "Pieces", "60");
    expect(film.getByText("40 rolls still due after this.")).toBeVisible();
  });

  it("goes back to the usual date for a lot that is new", async () => {
    query(lotRefs.check, ({ code, expiresOn }) =>
      answer(
        code === "OLD" && expiresOn !== "2027-05-01"
          ? {
              code: "LOT_OTHER_DATE",
              values: { lot: "OLD", date: "2027-05-01" },
            }
          : null,
      ),
    );
    openPage("receive/d1");
    const tea = product("Green tea");
    const date = () => tea.getByLabelText("Best before");
    type(tea, "Lot", "old");
    await waitFor(() => expect(date()).toHaveValue("2027-05-01"));
    type(tea, "Lot", "NEW");
    expect(date()).toHaveValue("2027-11-06");
  });

  it("checks the lot and its date while they are typed", async () => {
    query(lotRefs.check, ({ code, expiresOn }) =>
      answer(
        code === "OLD" && expiresOn !== "2027-05-01"
          ? {
              code: "LOT_OTHER_DATE",
              values: { lot: "OLD", date: "2027-05-01" },
            }
          : null,
      ),
    );
    const receive = command(deliveryRefs.receive);
    openPage("receive/d1");
    const tea = product("Green tea");
    const date = () => tea.getByLabelText("Best before");
    // The date it has already is better than the guess, but not than a label.
    type(tea, "Lot", "old");
    await waitFor(() => expect(date()).toHaveValue("2027-05-01"));
    expect(tea.getByText("The date this lot has already.")).toBeVisible();
    type(tea, "Best before", "2027-06-01");
    expect(
      await tea.findByText(
        "Lot OLD is known with the best-before date May 1, 2027.",
      ),
    ).toBeVisible();
    type(tea, "Lot", "NEW");
    type(tea, "Best before", "2027-01-20");
    expect(
      tea.getByText("Only 10 days left on it. Check the label."),
    ).toBeVisible();
    type(tea, "Best before", "2027-01-01");
    expect(tea.getByText("This has expired. Refuse it instead.")).toBeVisible();
    press("Receive");
    expect(receive).not.toHaveBeenCalled();
  });

  it("receives two lots of one product", async () => {
    const receive = command(deliveryRefs.receive);
    openPage("receive/d1");
    type(product("Stretch film"), "Pieces", "40");
    press("+ Lot of Stretch film");
    const more = product("Stretch film, another lot");
    type(more, "Pieces", "60");
    press("Receive");
    expect(more.getByText("Enter the lot.")).toBeVisible();
    type(more, "Lot", "sf-2");
    press("Receive");
    await waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive.mock.calls[0]![0].lines).toMatchObject([
      { productId: "film", pieces: 40, lot: "SF-1" },
      { productId: "film", pieces: 60, lot: "SF-2" },
      { productId: "tea" },
    ]);
  });

  it("does not mind one lot on two lines with another date than it had", async () => {
    query(lotRefs.check, ({ expiresOn }) =>
      answer(
        expiresOn === "2027-08-08"
          ? null
          : {
              code: "LOT_OTHER_DATE",
              values: { lot: "GT-1", date: "2027-08-08" },
            },
      ),
    );
    openPage("receive/d1");
    type(product("Green tea"), "Best before", "2027-09-09");
    press("+ Lot of Green tea");
    const more = product("Green tea, another lot");
    type(more, "Pieces", "20");
    type(more, "Lot", "GT-1");
    await waitFor(() =>
      expect(more.getByLabelText("Best before")).toHaveValue("2027-08-08"),
    );
    expect(product("Green tea").getByLabelText("Best before")).toHaveValue(
      "2027-09-09",
    );
  });

  it("asks about a delivery note it knows", async () => {
    const receive = command(
      deliveryRefs.receive,
      refusal("NOTE_USED", { note: "DN-1", from: "Doi Tea" }, "deliveryNote"),
    );
    openPage("receive/d1");
    fireEvent.change(screen.getByLabelText("Delivery note (optional)"), {
      target: { value: "DN-1" },
    });
    press("Receive");
    const separate = await screen.findByRole("checkbox", {
      name: /This is a separate delivery/,
    });
    expect(
      screen.getByText(
        "DN-1 was already used for Doi Tea. Is this a separate delivery?",
      ),
    ).toBeVisible();
    fireEvent.click(separate);
    press("Receive");
    await waitFor(() => expect(receive).toHaveBeenCalledTimes(2));
    expect(receive.mock.calls[0]![0]).not.toHaveProperty("separate");
    expect(receive.mock.calls[1]![0]).toMatchObject({
      deliveryNote: "DN-1",
      separate: true,
    });
  });

  it("says how to split more than 50 pallets", () => {
    const receive = command(deliveryRefs.receive);
    openPage("receive/d1");
    type(product("Stretch film"), "Per pallet", "1");
    expect(
      screen.getByText("This makes 102 pallets. One go takes at most 50."),
    ).toBeVisible();
    press("Receive");
    expect(receive).not.toHaveBeenCalled();
  });

  it("does not receive what nobody ordered", () => {
    serve({ status: "REQUESTED" });
    openPage("receive/d1");
    press("Mark as ordered");
    expect(now.page()).toBe("expect/d1");
  });

  it("offers no spots to somebody who may not move pallets", () => {
    openPage("receive/d1", {}, { grants: ["stock.goods.handle"] });
    expect(button("Receive")).toBeVisible();
    expect(screen.queryByRole("button", { name: /find spots/ })).toBeNull();
  });

  it("takes parts of a unit, but only whole pieces", async () => {
    const receive = command(deliveryRefs.receive);
    const { unmount } = openPage("receive/d1");
    const film = product("Stretch film");
    type(film, "Pieces", "2.5");
    type(film, "Per pallet", "0.5");
    expect(film.getByText(/^5 pallets\./)).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: /Green tea/ }));
    press("Receive");
    await waitFor(() => expect(receive).toHaveBeenCalled());
    expect(receive.mock.calls[0]![0].lines).toEqual([
      { productId: "film", pieces: 2.5, piecesPerPallet: 0.5, lot: "SF-1" },
    ]);
    unmount();
    openPage("receive/d1", {
      products: [
        {
          id: "film",
          sku: "F-1",
          name: "Stretch film",
          unit: "PCS",
          condition: "",
        },
      ],
    });
    product("Stretch film").getByLabelText("Pieces").focus();
    type(product("Stretch film"), "Pieces", "2.5");
    press("Receive");
    expect(
      product("Stretch film").getByText("Type a whole number, such as 12."),
    ).toBeVisible();
    expect(receive).toHaveBeenCalledTimes(1);
  });

  it("keeps what was typed while the delivery is read again", () => {
    openPage("receive/d1");
    type(product("Stretch film"), "Pieces", "12");
    query(deliveryRefs.get, () => undefined);
    now.change({});
    expect(product("Stretch film").getByLabelText("Pieces")).toHaveValue("12");
  });

  it("asks before what was typed is lost", async () => {
    openPage("receive/d1");
    type(product("Stretch film"), "Pieces", "1");
    press("Back");
    expect(await screen.findByRole("dialog")).toBeVisible();
    expect(now.page()).toBe("receive/d1");
  });

  it("ignores vertical touch scroll and stray taps on the pallets, and takes a horizontal slide", () => {
    openPage("receive/d1");
    const film = product("Stretch film");
    const dial = film.getByRole("slider", { name: "Pieces · Stretch film" });
    const track = dial.parentElement!;
    track.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 200,
        height: 60,
        right: 200,
        bottom: 60,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    // A bare tap on a touch screen does not change the received quantity.
    fireEvent.pointerDown(track, {
      pointerId: 1,
      pointerType: "touch",
      button: 0,
      clientX: 40,
      clientY: 30,
    });
    fireEvent.pointerUp(track, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 40,
      clientY: 30,
    });
    expect(film.getByLabelText("Pieces")).toHaveValue("100");

    // Vertical scrolling that starts on the pallets never changes the quantity.
    fireEvent.pointerDown(track, {
      pointerId: 2,
      pointerType: "touch",
      button: 0,
      clientX: 40,
      clientY: 30,
    });
    fireEvent.pointerMove(track, {
      pointerId: 2,
      pointerType: "touch",
      clientX: 44,
      clientY: 60,
    });
    fireEvent.pointerMove(track, {
      pointerId: 2,
      pointerType: "touch",
      clientX: 120,
      clientY: 90,
    });
    fireEvent.pointerUp(track, {
      pointerId: 2,
      pointerType: "touch",
      clientX: 120,
      clientY: 90,
    });
    expect(film.getByLabelText("Pieces")).toHaveValue("100");

    // A deliberate horizontal slide sets the quantity: half of the second of
    // three pallets, which is where the finger is.
    fireEvent.pointerDown(track, {
      pointerId: 3,
      pointerType: "touch",
      button: 0,
      clientX: 160,
      clientY: 30,
    });
    fireEvent.pointerMove(track, {
      pointerId: 3,
      pointerType: "touch",
      clientX: 100,
      clientY: 31,
    });
    fireEvent.pointerUp(track, {
      pointerId: 3,
      pointerType: "touch",
      clientX: 100,
      clientY: 31,
    });
    expect(film.getByLabelText("Pieces")).toHaveValue("60");
  });

  it("speaks Thai, and needs the right to handle goods", () => {
    const { unmount } = openPage("receive/d1", {}, { locale: "th" });
    expect(button("รับของและหาช่อง")).toBeVisible();
    unmount();
    openPage(
      "receive/d1",
      {},
      { grants: LEAD.filter((code) => code !== "stock.goods.handle") },
    );
    expect(
      screen.getByText("You do not have permission to do this"),
    ).toBeVisible();
  });
});
