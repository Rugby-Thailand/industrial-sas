import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { shipmentRefs } from "@/lib/convex/stockApi";
import {
  booked,
  command,
  dispatch,
  FILM,
  now,
  openPage,
  refusal,
  serve,
  setUpTrade,
  shipment,
  STANDING,
  TODAY,
  written,
} from "../testing/trade";

setUpTrade();
const button = (name: string | RegExp) => screen.getByRole("button", { name });

/** Two pallets can leave; whoever asks for more is short. */
function servePick() {
  serve(shipmentRefs.pick, ({ lines, byHand }) => {
    const [line] = lines as { quantity: number; productId: string }[];
    const wanted = line?.quantity ?? 0;
    return {
      pallets: [
        ...(byHand as string[]).map((id) =>
          booked(id, id === "3" ? "A2" : "A1", { byHand: true }),
        ),
        ...[booked("3", "A2"), booked("2", "A1")].slice(0, wanted),
      ],
      short:
        wanted > 2
          ? [{ product: FILM, unit: "PALLETS", quantity: wanted - 2 }]
          : [],
      cut: false,
    };
  });
}
const ready = () => screen.findByRole("heading", { name: "Pick list" });

describe("planning a shipment", () => {
  it("picks pallets for a product, lights them and saves it for later", async () => {
    servePick();
    const save = command(shipmentRefs.save);
    openPage("ship//film");
    await ready();
    expect(
      screen.getByText(
        /^3 pallets \(120 rolls\) can leave\. Oldest goes first/,
      ),
    ).toBeVisible();
    fireEvent.click(button("Pallets: one more"));
    await screen.findByText("2 pallets · 80 pieces");
    expect([...now.layer().filter!.pallets!].sort()).toEqual(["2", "3"]);
    expect(now.layer().route?.stops).toHaveLength(2);
    fireEvent.click(button("Save for later"));
    await waitFor(() => expect(now.page()).toBe("b1/todo"));
    expect(save).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      leavesOn: TODAY,
      lines: [{ productId: "film", unit: "PALLETS", quantity: 2 }],
      byHand: [],
      acceptShort: false,
    });
    expect(now.message()).toBe("Shipment planned: 2 pallets");
  });

  it("says what is short, and saves that too", async () => {
    servePick();
    const save = command(shipmentRefs.save);
    openPage("ship//film");
    await ready();
    fireEvent.change(screen.getByRole("textbox", { name: "Pallets" }), {
      target: { value: "5" },
    });
    expect(
      await screen.findByText("Short: 3 pallets of Stretch film."),
    ).toBeVisible();
    fireEvent.click(button("Start loading"));
    await waitFor(() => expect(now.page()).toBe("b1/load/s1"));
    expect(save.mock.calls[0]![0]).toMatchObject({ acceptShort: true });
  });

  describe("a problem out of view", () => {
    const shown = vi.fn(function (this: Element) {
      return this.textContent;
    });
    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
      shown.mockClear();
    });
    const last = () => shown.mock.results.at(-1)?.value as unknown;

    it("is brought into view, at every press", async () => {
      Element.prototype.scrollIntoView = shown;
      openPage("ship");
      fireEvent.click(button("Save for later"));
      expect(last()).toBe("Choose a product, or click pallets on the map.");
      shown.mockClear();
      fireEvent.click(button("Save for later"));
      expect(shown).toHaveBeenCalled();
    });

    it("is brought into view when the server refuses", async () => {
      servePick();
      command(shipmentRefs.save, refusal("BUILDING_NOT_FOUND"));
      Element.prototype.scrollIntoView = shown;
      openPage("ship", { picked: ["3"] });
      await ready();
      fireEvent.click(button("Save for later"));
      await waitFor(() => expect(shown).toHaveBeenCalled());
      expect(last()).toBe("This building is not in this warehouse.");
    });
  });

  it("asks for a product before it saves", () => {
    openPage("ship");
    fireEvent.click(button("Save for later"));
    expect(
      screen.getByText("Choose a product, or click pallets on the map."),
    ).toBeVisible();
  });

  it("leaves out picked pallets that cannot leave, and says why", async () => {
    servePick();
    openPage("ship", { picked: ["3", "4"] });
    await ready();
    expect(screen.getByText("1 pallet is left out")).toBeVisible();
    expect(
      screen.getByText("P-000004 is on hold and cannot be shipped."),
    ).toBeVisible();
    expect(
      within(
        screen.getByRole("region", { name: "Pallets you picked" }),
      ).getByText("P-000003"),
    ).toBeVisible();
  });

  it("takes pallets by a click on the map and by their label", async () => {
    servePick();
    openPage("ship");
    const pick = (code: string, palletId?: string) =>
      act(() => {
        now.layer().onPick!(code, {
          additive: false,
          codes: [code],
          ...(palletId ? { palletId } : {}),
        });
      });
    pick("A2");
    await screen.findByRole("button", { name: "Leave out P-000003" });
    pick("A1");
    expect(now.message()).toMatch(/^Several pallets are in A1/);
    act(() => void now.layer().onCode!("ISAS:PALLET:1:2"));
    await screen.findByRole("button", { name: "Leave out P-000002" });
    pick("A3", "4");
    expect(now.message()).toBe("P-000004 is on hold and cannot be shipped.");
    pick("A2", "3");
    expect(
      screen.queryByRole("button", { name: "Leave out P-000003" }),
    ).toBeNull();
    // The click never opens the spot over the form.
    expect(now.page()).toBe("b1/ship");
  });

  it("opens with the same goods for the same customer", async () => {
    servePick();
    serve(shipmentRefs.dispatch, dispatch());
    const save = command(shipmentRefs.save);
    openPage("ship//again~d1");
    await ready();
    fireEvent.click(button("Save for later"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0]).toMatchObject({
      to: { kind: "CUSTOMER", name: "Baan Coffee" },
      lines: [{ productId: "film", unit: "PALLETS", quantity: 2 }],
    });
  });

  it("sends to one of our own buildings", async () => {
    servePick();
    const save = command(shipmentRefs.save);
    openPage("ship//film~b2");
    await ready();
    expect(screen.getByRole("radio", { name: "Our building" })).toBeChecked();
    fireEvent.click(button("Save for later"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0]).toMatchObject({
      to: { kind: "BUILDING", buildingId: "b2", name: "Hall 2" },
    });
  });

  it("does not offer it to somebody who may only look", () => {
    openPage("ship", { rights: [] });
    expect(
      screen.getByText(
        "You cannot plan shipments. Ask whoever manages access.",
      ),
    ).toBeVisible();
  });
});

describe("changing a shipment", () => {
  const open = async (over: Parameters<typeof shipment>[0] = {}) => {
    servePick();
    serve(shipmentRefs.get, shipment(over));
    openPage("ship/s1", {
      world: {
        standing: STANDING.map((one) =>
          one.id === "2" || one.id === "3" ? { ...one, shipmentId: "s1" } : one,
        ) as typeof STANDING,
      },
    });
    await ready();
  };

  it("goes on to loading without saving what nobody changed", async () => {
    await open();
    fireEvent.click(button("Start loading"));
    await waitFor(() => expect(now.page()).toBe("b1/load/s1"));
  });

  it("keeps what was typed when somebody else changed it, and offers the newest", async () => {
    await open({ rev: 4 });
    const save = command(
      shipmentRefs.save,
      refusal("PLAN_CHANGED_MEANWHILE", { number: "S-000101" }),
    );
    const note = () =>
      screen.getByRole<HTMLInputElement>("textbox", {
        name: "Delivery note or job",
      });
    fireEvent.change(note(), { target: { value: "DN-7" } });
    serve(shipmentRefs.get, shipment({ rev: 5, reference: "DN-6" }));
    fireEvent.click(button("Save"));
    const newest = await screen.findByRole("button", {
      name: "Load the newest version",
    });
    // The version it began with, not the one that came in meanwhile.
    expect(save.mock.calls[0]![0]).toMatchObject({ rev: 4, shipmentId: "s1" });
    expect(note().value).toBe("DN-7");
    fireEvent.click(newest);
    expect(note().value).toBe("DN-6");
  });

  it("keeps the field of a typed customer while it is empty", async () => {
    await open();
    const name = () => screen.getByRole("textbox", { name: "Name" });
    expect(name()).toHaveValue("Baan Coffee");
    fireEvent.change(name(), { target: { value: "" } });
    fireEvent.change(name(), { target: { value: "Baan Tea" } });
    const save = command(shipmentRefs.save, written());
    fireEvent.click(button("Save"));
    await waitFor(() =>
      expect(save.mock.calls[0]?.[0]).toMatchObject({
        to: { kind: "CUSTOMER", name: "Baan Tea" },
      }),
    );
  });

  it("marks the input that the server refused", async () => {
    await open();
    command(shipmentRefs.save, refusal("DATE_IN_THE_PAST", {}, "leavesOn"));
    fireEvent.change(screen.getByLabelText("Leaves on"), {
      target: { value: "2027-01-11" },
    });
    fireEvent.click(button("Save"));
    await waitFor(() =>
      expect(screen.getByLabelText("Leaves on")).toHaveAccessibleDescription(
        "This date has passed. Choose today or later.",
      ),
    );
    expect(now.page()).toBe("b1/ship/s1");
  });

  it("shows that it has left meanwhile", async () => {
    await open();
    serve(shipmentRefs.get, shipment({ status: "SENT", pallets: [] }));
    expect(await screen.findByText("This shipment has left.")).toBeVisible();
  });
});
