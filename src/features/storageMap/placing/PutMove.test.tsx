import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { moveRefs, palletRefs } from "@/lib/convex/stockApi";
import {
  command,
  now,
  on,
  openPage,
  pallet,
  place,
  refusal,
  setUpPlacing,
  written,
} from "../testing/placing";

setUpPlacing();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const ids = (count: number, from = 1) =>
  Array.from({ length: count }, (_, i) => String(from + i));

describe("putting pallets away", () => {
  const world = {
    places: [place("A1"), place("A2"), place("A3")],
    waiting: ids(3).map((id) => pallet(id)),
    standing: [on("A2", pallet("9"))],
  };

  it("suggests the spot with the same product and puts them there", async () => {
    const put = command(palletRefs.putAway);
    openPage("put", world, { picked: ids(3) });
    expect(
      screen.getByRole("heading", { name: "Put away 3 pallets" }),
    ).toBeVisible();
    expect(screen.getByRole("radio", { name: /^A2/ })).toBeChecked();
    expect(screen.getByText("Same product here · Suggested")).toBeVisible();
    fireEvent.click(button("Mark 3 as placed"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(put).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      locationId: "id-A2",
      palletIds: ids(3),
      how: "PLACE",
    });
    expect(now.message()).toBe("3 × Stretch film put on A2");
    expect(now.desk().picked.size).toBe(0);
  });

  it("shows the spots with room, the pallets on the chosen one and takes a click", () => {
    openPage("put", { ...world, closed: { A3: "Leak" } }, { picked: ids(2) });
    const { filter, ghosts, selected } = now.layer();
    expect(filter?.room).toEqual(
      new Map([
        ["A1", 4],
        ["A2", 3],
      ]),
    );
    expect(selected).toEqual(["A2"]);
    expect(ghosts).toEqual({
      code: "A2",
      seats: [
        { c: 1, l: 0, heightMm: 1_400 },
        { c: 0, l: 1, heightMm: 1_400 },
      ],
    });
    const pick = (code: string) =>
      act(() => {
        now.layer().onPick?.(code, { additive: false, codes: [code] });
      });
    pick("A3");
    expect(screen.getByText("A3 is closed: Leak.")).toBeVisible();
    expect(screen.getByRole("radio", { name: /^A2/ })).toBeChecked();
    pick("A1");
    expect(screen.queryByText("A3 is closed: Leak.")).toBeNull();
    expect(screen.getByRole("radio", { name: /^A1/ })).toBeChecked();
  });

  it("keeps the chosen spot while it has room, then says why it changed", () => {
    openPage("put", world, { picked: ids(1) });
    fireEvent.click(screen.getByRole("radio", { name: /^A3/ }));
    now.change({
      ...world,
      standing: [...world.standing, on("A3", pallet("20"))],
    });
    expect(screen.getByRole("radio", { name: /^A3/ })).toBeChecked();
    now.change({ ...world, closed: { A3: "Leak" } });
    expect(screen.getByText("A3 is closed: Leak.")).toBeVisible();
    expect(screen.getByRole("radio", { name: /^A2/ })).toBeChecked();
  });

  it("goes on with those that did not fit", async () => {
    const put = command(palletRefs.putAway);
    openPage(
      "put/id-A1",
      { ...world, waiting: ids(6).map((id) => pallet(id)) },
      { picked: ids(6) },
    );
    expect(
      screen.getByText("Only 4 of 6 fit on A1. The other 2 come next."),
    ).toBeVisible();
    fireEvent.click(button("Mark 4 as placed"));
    await waitFor(() =>
      expect(now.message()).toBe("4 pallets done on A1. 2 to go."),
    );
    expect(put.mock.calls[0]![0]).toMatchObject({ palletIds: ids(4) });
    expect(now.page()).toBe("put/id-A1");
    expect(
      screen.getByRole("heading", { name: "Put away 2 pallets" }),
    ).toBeVisible();
  });

  it("wants the label first when the warehouse scans, but reserves without", async () => {
    const put = command(palletRefs.putAway);
    openPage(
      "put",
      { ...world, rules: { scanLabels: true } },
      { picked: ["1"] },
    );
    expect(button("Mark 1 as placed")).toBeDisabled();
    expect(screen.getByText("Scan A2 to mark them as placed.")).toBeVisible();
    const field = screen.getByLabelText("Another spot");
    const type = (value: string) => {
      fireEvent.change(field, { target: { value } });
      fireEvent.keyDown(field, { key: "Enter" });
    };
    type("B7");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No spot here has the code B7.",
    );
    // "ISAS:LOCATION:1:id-A1" from a scanner, with the Thai keyboard on.
    type("ณฆฤฆซศฯฉฤธณฯ์ซๅซรกขฤๅ");
    expect(screen.getByText("A1 scanned.")).toBeVisible();
    fireEvent.click(button("Mark 1 as placed"));
    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(put.mock.calls[0]![0]).toMatchObject({
      locationId: "id-A1",
      scanned: "SCAN",
    });
  });

  it("reserves a spot", async () => {
    const put = command(palletRefs.putAway);
    openPage(
      "put",
      { ...world, rules: { scanLabels: true } },
      { picked: ["1"] },
    );
    fireEvent.click(button("Reserve only"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(put.mock.calls[0]![0]).toMatchObject({ how: "RESERVE" });
    expect(now.message()).toBe("A2 reserved for 1 × Stretch film");
  });

  it("says why no spot can take them and offers to make room", () => {
    openPage(
      "put",
      {
        places: [place("A1"), place("A2", { h: 1_000 }), place("A3")],
        waiting: [pallet("1")],
        closed: { A1: "Leak", A3: "Leak" },
      },
      { picked: ["1"] },
    );
    expect(screen.getByText("No spot can take this pallet")).toBeVisible();
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual(["1 spot is too low.", "2 spots are closed."]);
    fireEvent.click(button("Free up space"));
    expect(now.page()).toBe("tidy");
  });

  it("warns when nobody set the conditions of the spot", () => {
    openPage(
      "put",
      { waiting: [pallet("1", { productId: "tea" })] },
      { picked: ["1"] },
    );
    expect(
      screen.getByText(
        "A1 has no storage conditions set. Check it yourself: this pallet needs a dry area.",
      ),
    ).toBeVisible();
  });

  it("chooses the level of a rack", () => {
    const rack = (level: number) =>
      place(`R1-${level}`, { bay: "R1", level, rack: true, h: 1_700 });
    openPage(
      "put",
      { places: [rack(2), rack(1)], waiting: [pallet("1")] },
      { picked: ["1"] },
    );
    const levels = screen.getByRole("radiogroup", { name: "Level" });
    expect(levels).toHaveTextContent("12");
    fireEvent.click(screen.getByRole("radio", { name: "1" }));
    expect(now.layer().selected).toEqual(["R1-1"]);
  });

  it("sends many pallets in parts and stops at a refusal", async () => {
    const many = ids(130);
    let calls = 0;
    const put = command(palletRefs.putAway);
    put.mockImplementation(() =>
      ++calls < 2 ? written() : refusal("PLACE_FULL", { place: "HALL" }),
    );
    openPage(
      "put",
      {
        places: [place("HALL", { w: 40_000, d: 40_000 })],
        waiting: many.map((id) => pallet(id)),
      },
      { picked: many },
    );
    fireEvent.click(button("Mark 130 as placed"));
    expect(await screen.findByText("HALL has no free position.")).toBeVisible();
    expect(
      screen.getByText(
        "50 of 130 pallets are done. The others are still ticked.",
      ),
    ).toBeVisible();
    expect(put.mock.calls.map(([content]) => content.palletIds)).toEqual([
      ids(50),
      ids(50, 51),
    ]);
    expect(
      screen.getByRole("heading", { name: "Put away 80 pallets" }),
    ).toBeVisible();
    put.mockImplementation(() => written());
    fireEvent.click(button("Mark 80 as placed"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(put).toHaveBeenCalledTimes(4);
  });

  it("sends pallets without a size to be measured", () => {
    openPage(
      "put",
      { waiting: [pallet("1", { h: null }), pallet("2")] },
      { picked: ids(2) },
    );
    expect(
      screen.getByRole("heading", { name: "Put away 1 pallet" }),
    ).toBeVisible();
    fireEvent.click(button("Add size"));
    expect(now.page()).toBe("size");
    expect(now.desk().picked.size).toBe(2);
  });

  it("shows the refusal of the server and stays", async () => {
    command(
      palletRefs.putAway,
      refusal("PLACE_BEING_COUNTED", { place: "A2" }),
    );
    openPage("put", world, { picked: ["1"] });
    fireEvent.click(button("Mark 1 as placed"));
    expect(await screen.findByText(/A2 is being counted/)).toBeVisible();
    expect(now.page()).toBe("put");
  });

  it("goes back without doing anything", async () => {
    openPage("put", world, { picked: ["1"] });
    fireEvent.click(button("Back"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(now.desk().picked.size).toBe(1);
  });

  it("says what to do when nothing is ticked", () => {
    openPage("put", world, { locale: "th" });
    expect(screen.getByText("ยังไม่ได้เลือกพาเลท")).toBeVisible();
    fireEvent.click(button("ไปหน้างานที่ต้องทำ"));
    expect(now.page()).toBe("todo");
  });

  it("speaks Thai", () => {
    openPage("put", world, { picked: ids(3), locale: "th" });
    expect(
      screen.getByRole("heading", { name: "เก็บเข้าช่อง 3 พาเลท" }),
    ).toBeVisible();
    expect(button("วางแล้ว 3 พาเลท")).toBeEnabled();
  });
});

describe("moving pallets", () => {
  const stack = [
    on("A1", pallet("1")),
    on("A1", pallet("2"), { seat: { c: 0, l: 1 } }),
  ];
  const world = {
    places: [place("A1"), place("A2"), place("A3")],
    standing: stack,
  };

  it("takes a stack down from the top", async () => {
    const move = command(moveRefs.moveNow);
    openPage("move/id-A3", world, { picked: ids(2) });
    expect(now.layer().arrows).toEqual([
      { from: "A1", to: "A3", kind: "planning" },
    ]);
    fireEvent.click(button("Mark 2 as moved"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(move).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      locationId: "id-A3",
      palletIds: ["2", "1"],
    });
    expect(now.message()).toBe("2 × Stretch film moved from A1 to A3");
  });

  it("plans the move for later, also when labels are scanned", async () => {
    const plan = command(moveRefs.plan);
    openPage(
      "move/id-A3",
      { ...world, rules: { scanLabels: true } },
      { picked: ids(2) },
    );
    expect(button("Mark 2 as moved")).toBeDisabled();
    fireEvent.click(button("Plan only"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(plan.mock.calls[0]![0].moves).toEqual([
      { palletId: "2", locationId: "id-A3" },
      { palletId: "1", locationId: "id-A3" },
    ]);
  });

  it("does not leave a pallet in the air", () => {
    openPage("move", world, { picked: ["1"] });
    expect(
      screen.getByText("P-2 stands on P-1 and is not ticked."),
    ).toBeVisible();
    expect(button("Mark 1 as moved")).toBeDisabled();
    fireEvent.click(button("Take it along"));
    expect(button("Mark 2 as moved")).toBeEnabled();
  });

  it("changes the spot of a move that is planned", () => {
    openPage(
      "move/id-A2",
      { ...world, standing: [on("A1", pallet("1"), { to: "A2" })] },
      { picked: ["1"] },
    );
    expect(
      screen.getByRole("heading", { name: "Change the spot of 1 pallet" }),
    ).toBeVisible();
    expect(
      screen.getByText("A2 is kept for them already. Choose another spot."),
    ).toBeVisible();
    expect(button("Only change the plan")).toBeEnabled();
  });

  it("waits while the spot they stand on is being counted", () => {
    openPage("move", { ...world, counting: ["A1"] }, { picked: ids(2) });
    expect(screen.getByText(/A1 is being counted/)).toBeVisible();
    expect(button("Mark 2 as moved")).toBeDisabled();
  });

  it("is not there for somebody who may only look", () => {
    openPage("move", world, { picked: ids(2), grants: ["stock.goods.handle"] });
    expect(screen.getByText("You cannot do this")).toBeVisible();
  });
});
