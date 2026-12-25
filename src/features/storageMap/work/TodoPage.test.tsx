import {
  answer,
  calls,
  NOW,
  DAY,
  openPage,
  pallet,
  refuse,
  resetServer,
} from "../testing/work";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { CODE } from "../../../../convex/model/authorization/featureRegistry";

beforeEach(resetServer);
const person = { id: "u1", name: "Nok" };
const section = (name: RegExp | string) => screen.getByRole("region", { name });
const press = (name: RegExp | string) =>
  userEvent.click(screen.getByRole("button", { name }));

describe("to do", () => {
  it("says so when nothing waits", () => {
    openPage(
      { at: "todo" },
      { settings: [{ placeId: "id-A1", countedAt: NOW - DAY }] },
    );
    expect(screen.getByText(/Nothing is waiting/)).toBeVisible();
    expect(screen.getByText(/still fit/)).toHaveTextContent("11 still fit");
  });

  it("does not say so while a list is still coming", () => {
    answer("stock/moves:list", undefined);
    openPage(
      { at: "todo" },
      { settings: [{ placeId: "id-A1", countedAt: NOW - DAY }] },
    );
    expect(screen.queryByText(/Nothing is waiting/)).toBeNull();
    expect(screen.getByText("Loading the rest…")).toBeVisible();
    expect(screen.getByTestId("open-work")).toBeEmptyDOMElement();
  });

  it.each([
    { at: "todo" },
    { at: "stock", tab: "spots" },
    { at: "spot", id: "id-A1" },
  ] as const)(
    "says nothing is empty before the stock is there: $at",
    (page) => {
      openPage(page, { loading: true });
      expect(screen.getByText("Loading the stock…")).toBeVisible();
      expect(
        screen.queryByText(/Nothing is|empty|still fit|Room for/i),
      ).toBeNull();
    },
  );

  it("opens a spot for the pallets of one product", async () => {
    const seen = openPage(
      { at: "todo" },
      { waiting: [pallet("w1"), pallet("w2"), pallet("raw", { h: null })] },
    );
    expect(section("Need a spot")).toHaveTextContent("2 pallets");
    await press("Choose a spot for Film");
    expect(seen.opened).toEqual([{ at: "put" }]);
    expect([...seen.desk.picked]).toEqual(["w1", "w2"]);
  });

  it("shows one kind of work", async () => {
    const seen = openPage(
      { at: "todo" },
      {
        waiting: [pallet("w1")],
        stock: [{ id: "h", at: "A1", pallet: { hold: "DAMAGED" } }],
      },
    );
    await userEvent.click(screen.getByRole("radio", { name: /^In/ }));
    expect(seen.opened).toEqual([{ at: "todo", tab: "in" }]);
    expect(seen.options[0]).toEqual({ replace: true });
    expect(section("Need a spot")).toBeVisible();
    expect(screen.queryByRole("region", { name: "On hold" })).toBeNull();
    expect(screen.getByRole("radio", { name: /^Out/ })).toBeDisabled();
  });

  it("confirms and releases reserved pallets in place", async () => {
    openPage(
      { at: "todo" },
      {
        stock: [{ id: "r", at: "A2", stored: false }],
        rules: { scanLabels: false },
      },
    );
    await press("The pallets are placed in A2");
    expect(calls).toEqual([
      {
        name: "stock/handling:confirm",
        args: {
          warehouseId: "warehouse",
          buildingId: "house",
          palletIds: ["r"],
        },
      },
    ]);
    expect(await screen.findByText("1 × Film put on A2")).toBeVisible();
    expect(screen.getByRole("button", { name: "Undo" })).toBeVisible();
  });

  it("asks to scan the spot when labels are scanned", async () => {
    const seen = openPage(
      { at: "todo" },
      {
        stock: [{ id: "r", at: "A2", stored: false }],
        rules: { scanLabels: true },
      },
    );
    await press("The pallets are placed in A2");
    expect(calls).toEqual([]);
    expect(seen.opened).toEqual([{ at: "place", id: "id-A2" }]);
  });

  it("says why a step was refused", async () => {
    refuse("stock/handling:release", "PLACE_BEING_COUNTED", { place: "A2" });
    openPage({ at: "todo" }, { stock: [{ id: "r", at: "A2", stored: false }] });
    await press("Give back the space in A2");
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("status")
          .map((one) => one.textContent)
          .join(),
      ).toMatch(/A2/),
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("moves pallets on, and keeps a note with the move", async () => {
    const move = {
      state: "planned",
      from: { id: "id-A1", code: "A1" },
      to: { id: "id-A2", code: "A2" },
      by: person,
      since: NOW,
      pallet: {
        id: "top",
        code: "P-top",
        pieces: 100,
        product: "Film",
        unit: "pcs",
      },
    };
    answer("stock/moves:list", { items: [{ id: "m1", ...move }], more: false });
    const seen = openPage({ at: "todo" });
    expect(seen.layer.arrows).toEqual([
      { from: "A1", to: "A2", kind: "underway" },
    ]);
    const moves = within(section("Moves"));
    await userEvent.click(moves.getByRole("button", { name: "Picked up" }));
    expect(calls[0]).toMatchObject({
      name: "stock/moves:pickUp",
      args: { palletIds: ["top"] },
    });
    await userEvent.click(
      moves.getByRole("button", { name: "Report a problem" }),
    );
    await userEvent.click(moves.getByRole("button", { name: "Report" }));
    expect(moves.getByText(/Say in a few words/)).toBeVisible();
    await userEvent.type(moves.getByRole("textbox"), "Blocked{Enter}");
    expect(calls[1]).toEqual({
      name: "stock/moves:note",
      args: { warehouseId: "warehouse", palletIds: ["top"], text: "Blocked" },
    });
    await waitFor(() => expect(moves.queryByRole("textbox")).toBeNull());
  });

  it("lights a list on the map and puts the light out again", async () => {
    const seen = openPage(
      { at: "todo" },
      { stock: [{ id: "h", at: "A2", pallet: { hold: "DAMAGED" } }] },
    );
    const hold = within(section("On hold"));
    await userEvent.click(hold.getByRole("button", { name: "Show on map" }));
    expect(seen.layer.filter?.places).toEqual(new Set(["A2"]));
    expect(seen.layer.filter?.pallets).toEqual(new Set(["h"]));
    expect(seen.layer.legend).toMatch(/on hold/);
    await userEvent.click(
      hold.getByRole("button", { name: "Show everything" }),
    );
    expect(seen.layer.filter).toBeUndefined();
  });

  it("asks before a missing pallet is written off", async () => {
    openPage(
      { at: "todo" },
      { missing: [{ ...pallet("lost"), lastPlaceId: "id-A1" }] },
    );
    await press("Remove P-lost from stock");
    expect(calls).toEqual([]);
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Remove from stock",
      }),
    );
    expect(calls[0]).toEqual({
      name: "stock/handling:writeOffMissing",
      args: {
        warehouseId: "warehouse",
        palletIds: ["lost"],
        reason: "MISSING_AT_COUNT",
      },
    });
  });

  it("starts a count with the spots that waited longest", async () => {
    const seen = openPage({ at: "todo" });
    await press("Count 1 spot");
    expect(seen.opened).toEqual([{ at: "countStart" }]);
    expect([...seen.desk.chosen]).toEqual(["id-A1"]);
  });

  it("shows a reader the work without the buttons", () => {
    openPage(
      { at: "todo" },
      { rights: [CODE.buildings.read], waiting: [pallet("w1")] },
    );
    expect(section("Need a spot")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Choose a spot/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ship out" })).toBeNull();
  });

  it("shows what the server knows", async () => {
    const film = { productId: "film", name: "Film", unit: "pcs", sku: "F" };
    answer("stock/shipments:list", {
      items: [
        {
          id: "s1",
          number: "S-1",
          to: { name: "Blue Shop" },
          leavesOn: "2026-12-23",
          reference: "DN 7",
          late: true,
          pallets: 4,
          loaded: 1,
          waiting: 2,
          short: [{ product: film, unit: "PALLETS", quantity: 2 }],
          parts: [],
        },
      ],
      more: false,
    });
    const delivery = {
      number: "D-1",
      supplierName: "Mill",
      reference: null,
      expectedOn: "2026-12-25",
      late: false,
      lines: [{ product: film, due: 500 }],
    };
    answer("stock/deliveries:list", {
      items: [
        { ...delivery, id: "d1", status: "EXPECTED" },
        { ...delivery, id: "d2", status: "REQUESTED" },
      ],
      cursor: null,
      more: false,
    });
    // Two pallets of 100 stand here.
    answer("stock/products:minimums", {
      items: [
        {
          product: film,
          least: 1_000,
          orderUpTo: 1_000,
          coming: 200,
          perPallet: 100,
          supplierName: "Mill",
        },
      ],
      more: false,
    });
    const seen = openPage({ at: "todo" });
    // One shipment, one delivery that was ordered, one product that runs low
    // and one round of counting. The tab says the same number as the page.
    expect(
      screen
        .getAllByRole<HTMLInputElement>("radio")
        .map(({ labels }) => labels![0]!.textContent),
    ).toEqual(["All", "Out1", "In1", "Moves", "Checks2"]);
    expect(screen.getByTestId("open-work")).toHaveTextContent(/^4$/);
    const shipments = section("Shipments");
    expect(shipments).toHaveTextContent("Short: 2 pallets of Film");
    expect(shipments).toHaveTextContent("2 days late");
    expect(
      within(section("Deliveries due")).getAllByRole("listitem"),
    ).toHaveLength(1);
    await press("Add what came in");
    await press("Ask for all");
    expect(calls).toEqual([
      {
        name: "stock/shipments:fill",
        args: { warehouseId: "warehouse", shipmentId: "s1" },
      },
      {
        name: "stock/deliveries:askAll",
        args: {
          warehouseId: "warehouse",
          buildingId: "house",
          productIds: ["film"],
        },
      },
    ]);
    await press("Continue loading");
    expect(seen.opened).toEqual([{ at: "load", id: "s1" }]);
  });

  it("asks for as many products as one change takes, and says so", async () => {
    answer("stock/products:minimums", {
      items: Array.from({ length: 70 }, (_, i) => ({
        product: { productId: `p${i}`, name: `Product ${i}`, unit: "pcs" },
        least: 100,
        orderUpTo: null,
        coming: 0,
        perPallet: 100,
      })),
      more: false,
    });
    openPage({ at: "todo" });
    await press("Ask for the first 50");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args.productIds).toHaveLength(50);
  });

  it("speaks Thai", () => {
    openPage({ at: "todo" }, { locale: "th", waiting: [pallet("w1")] });
    expect(section("รอช่องเก็บ")).toHaveTextContent("1 พาเลท");
  });

  it("keeps ticks for the form that ships", async () => {
    const seen = openPage({ at: "todo" });
    act(() => seen.desk.setPicked(new Set(["top"])));
    await press("Ship out");
    // Nothing was ticked on this page, so the form starts empty.
    expect(seen.desk.picked.size).toBe(0);
  });
});
