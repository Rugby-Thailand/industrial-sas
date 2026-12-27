import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { shipmentRefs } from "@/lib/convex/stockApi";
import { flowRules } from "../../../../convex/model/stock/flow";
import {
  booked,
  changeWorld,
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
  written,
  type World,
} from "../testing/trade";

setUpTrade();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const tick = (code: string) =>
  screen.getByRole<HTMLInputElement>("checkbox", {
    name: new RegExp(code),
  });
/** Three pallets; the first stands under the second. */
const THREE = [
  booked("3", "A2"),
  booked("2", "A1", { l: 1 }),
  booked("1", "A1"),
];
const loaded = (...ids: string[]) =>
  THREE.map((pallet) =>
    ids.includes(pallet.id)
      ? { ...pallet, loadedAt: 1, loadedBy: { id: "u2", name: "Nid" } }
      : pallet,
  );
const open = (over: Parameters<typeof shipment>[0] = {}, world: World = {}) => {
  serve(shipmentRefs.get, shipment({ pallets: THREE, ...over }));
  return openPage("load/s1", { world });
};

describe("loading", () => {
  it("saves every tick by itself, and shows what others ticked", async () => {
    open();
    const heard = command(shipmentRefs.tick);
    expect(screen.getByText("0 of 3 pallets loaded")).toBeVisible();
    fireEvent.click(tick("P-000003"));
    await waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    expect(heard).toHaveBeenCalledWith({
      warehouseId: "w1",
      shipmentId: "s1",
      palletId: "3",
      on: true,
      scanned: "MANUAL",
    });
    serve(shipmentRefs.get, shipment({ pallets: loaded("3", "2") }));
    expect(await screen.findByText("2 of 3 pallets loaded")).toBeVisible();
    expect(tick("P-000002")).toBeChecked();
    expect(tick("P-000002")).toHaveAccessibleName(/loaded by Nid/);
    expect(now.layer().route?.done).toEqual(new Set(["A2"]));
  });

  it("says which pallet comes first", () => {
    open();
    fireEvent.click(tick("P-000001"));
    expect(
      screen.getByText("P-000002 is on top of P-000001. Load that one first."),
    ).toBeVisible();
    expect(tick("P-000001")).not.toBeChecked();
  });

  it("ticks by a scan, on the page or anywhere", async () => {
    open();
    const heard = command(shipmentRefs.tick);
    const field = screen.getByRole("textbox", {
      name: "Scan or tick pallets",
    });
    const scan = (text: string) => {
      fireEvent.change(field, { target: { value: text } });
      fireEvent.keyDown(field, { key: "Enter" });
    };
    scan("P-000004");
    expect(
      screen.getByText("This pallet is not in this shipment."),
    ).toBeVisible();
    scan("3");
    await waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    expect(heard.mock.calls[0]![0]).toMatchObject({
      palletId: "3",
      scanned: "SCAN",
    });
    act(() => void now.layer().onCode!("ISAS:PALLET:1:2"));
    await waitFor(() => expect(heard).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(now.message()).toBe("P-000002 goes on the truck."),
    );
  });

  it("ships what is loaded, keeps the rest, and opens the delivery note", async () => {
    open({ pallets: loaded("3") });
    serve(shipmentRefs.dispatch, dispatch());
    const send = command(shipmentRefs.send, () => {
      // The shipment closes before the answer is here.
      serve(shipmentRefs.get, shipment({ status: "SENT", pallets: [] }));
      return written({ dispatchId: "d1" });
    });
    expect(
      screen.getByRole("checkbox", {
        name: /^Keep the other 2 pallets for this shipment/,
      }),
    ).toBeChecked();
    fireEvent.click(button("Ship 1 pallet"));
    await waitFor(() => expect(now.page()).toBe("b1/sent/d1"));
    expect(send).toHaveBeenCalledWith({
      warehouseId: "w1",
      shipmentId: "s1",
      palletIds: ["3"],
      rest: "KEEP",
    });
    expect(now.message()).toBe("1 pallet, 40 pieces shipped to Baan Coffee");
  });

  it("ships all that can leave when nothing is ticked", async () => {
    open({
      pallets: [
        booked("3", "A2"),
        booked("2", "A1", { move: "moving" }),
        booked("1", "OUT"),
      ],
    });
    const send = command(shipmentRefs.send);
    expect(tick("P-000002")).toBeDisabled();
    expect(
      screen.getByText("P-000002 is being moved. Finish that move first."),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: /^Keep the other/ }));
    fireEvent.click(button("Ship 2 pallets"));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0]![0]).toMatchObject({
      palletIds: ["3", "1"],
      rest: "DROP",
    });
    // Without a delivery note in the answer it goes back.
    await waitFor(() => expect(now.page()).toBe("b1/todo"));
  });

  it("marks nothing by a hand scanner while scanning is off", () => {
    open({}, { rules: { flow: flowRules({ flow: { scan: "off" } }) } });
    const heard = command(shipmentRefs.tick);
    act(() => void now.layer().onCode!("ISAS:PALLET:1:3"));
    expect(heard).not.toHaveBeenCalled();
    expect(tick("P-000003")).not.toBeChecked();
    expect(now.message()).toBeFalsy();
    // Any other code still goes where the map takes it.
    expect(now.layer().onCode!("A1")).toBe(false);
  });

  it("ticks by scanning only when labels have to be scanned", async () => {
    open({}, { rules: { scanLabels: true } });
    fireEvent.click(tick("P-000003"));
    expect(screen.getByText("Scan the label of P-000003.")).toBeVisible();
    fireEvent.click(button("Ship 3 pallets"));
    expect(screen.getByText("Scan the pallets first.")).toBeVisible();
    const heard = command(shipmentRefs.tick);
    act(() => void now.layer().onCode!("P-000003"));
    await waitFor(() =>
      expect(heard.mock.calls[0]?.[0]).toMatchObject({ scanned: "SCAN" }),
    );
    expect(screen.queryByText("Scan the pallets first.")).toBeNull();
  });

  it("shows a refusal beside its own pallet", async () => {
    open();
    command(
      shipmentRefs.tick,
      refusal("PALLET_IN_HAND", { pallet: "P-000003" }),
    );
    fireEvent.click(tick("P-000003"));
    expect(
      await screen.findByText(
        "P-000003 is being moved. Finish that move first.",
      ),
    ).toBeVisible();
    expect(tick("P-000003")).not.toBeChecked();
  });

  it("says it at once when a scanned one is refused", async () => {
    open();
    command(
      shipmentRefs.tick,
      refusal("PALLET_IN_HAND", { pallet: "P-000003" }),
    );
    act(() => void now.layer().onCode!("ISAS:PALLET:1:3"));
    expect(now.message()).toBe("P-000003 goes on the truck.");
    await waitFor(() =>
      expect(now.message()).toBe(
        "P-000003 is being moved. Finish that move first.",
      ),
    );
  });

  it("plans to bring the others to the waiting area", async () => {
    open(
      { pallets: [booked("3", "OUT"), ...THREE.slice(1)] },
      {
        standing: STANDING.map((one) =>
          one.id === "2" ? { ...one, to: "OUT" } : one,
        ),
      },
    );
    const bring = command(shipmentRefs.bringOut);
    expect(screen.getByText("1/3 · 1 on the way")).toBeVisible();
    expect(screen.getByText("1 of 3 pallets there")).toBeInTheDocument();
    fireEvent.click(button("Bring the rest"));
    await waitFor(() =>
      expect(bring).toHaveBeenCalledWith({
        warehouseId: "w1",
        shipmentId: "s1",
      }),
    );
  });

  it("offers to bring the others only once it knows where all of them go", () => {
    const standing = STANDING.map((one) =>
      one.id === "2" || one.id === "1" ? { ...one, to: "OUT" } : one,
    );
    open(
      { pallets: [booked("3", "OUT"), ...THREE.slice(1)] },
      { standing, coming: ["1", "2"] },
    );
    expect(screen.queryByRole("button", { name: "Bring the rest" })).toBeNull();
    changeWorld({ standing: STANDING });
    expect(button("Bring the rest")).toBeVisible();
  });

  it("names what is still short", () => {
    open({ short: [{ product: FILM, unit: "PALLETS", quantity: 1 }] as never });
    expect(
      screen.getByText("Still short: 1 pallet of Stretch film."),
    ).toBeVisible();
    expect(
      screen.getByRole("checkbox", { name: /^Keep the shipment open/ }),
    ).toBeChecked();
  });
});
