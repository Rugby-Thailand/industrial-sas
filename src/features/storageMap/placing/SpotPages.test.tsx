import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
} from "../testing/placing";

setUpPlacing();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const scan = (label: string, value: string) => {
  const field = screen.getByLabelText(label);
  fireEvent.change(field, { target: { value } });
  fireEvent.keyDown(field, { key: "Enter" });
};

describe("pallets that arrived on their spot", () => {
  const world = {
    places: [place("A1"), place("A2"), place("A3")],
    standing: [
      on("A1", pallet("1"), { state: "reserved" }),
      on("A1", pallet("2"), { state: "reserved", seat: { c: 1, l: 0 } }),
    ],
  };
  const FIELD = "Scan A1 or its pallets";

  it("is done with one scan of the spot", async () => {
    const confirm = command(palletRefs.confirm);
    openPage("place/id-A1", { ...world, rules: { scanLabels: true } });
    expect(button("Mark 2 as placed")).toBeDisabled();
    scan(FIELD, "ISAS:LOCATION:1:id-A1");
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(confirm).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      palletIds: ["1", "2"],
      scanned: "SCAN",
    });
    expect(now.message()).toBe("2 × Stretch film put on A1");
  });

  it("takes only the pallets whose own label was read", async () => {
    const confirm = command(palletRefs.confirm);
    openPage("place/id-A1", { ...world, rules: { scanLabels: true } });
    scan(FIELD, "P-2");
    expect(screen.getByRole("checkbox", { name: /P-1/ })).not.toBeChecked();
    fireEvent.click(button("Mark 1 as placed"));
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(confirm.mock.calls[0]![0]).toMatchObject({
      palletIds: ["2"],
      scanned: "MANUAL",
    });
  });

  it("says when the label is of another spot or pallet", () => {
    openPage("place/id-A1", {
      ...world,
      standing: [...world.standing, on("A2", pallet("9"))],
    });
    scan(FIELD, "A2");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This is A2. The pallets belong on A1.",
    );
    scan(FIELD, "P-9");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "P-9 does not belong on A1.",
    );
    act(() => {
      now.layer().onCode?.("A3");
    });
    expect(
      screen.getByText("This is A3. The pallets belong on A1."),
    ).toBeVisible();
  });

  it("does not tick others when somebody else confirms the one it was for", () => {
    const confirm = command(palletRefs.confirm);
    openPage("place/id-A1", world, { picked: ["1"] });
    expect(button("Mark 1 as placed")).toBeEnabled();
    now.change({
      ...world,
      standing: [on("A1", pallet("1")), world.standing[1]!],
    });
    expect(screen.getByRole("checkbox", { name: /P-2/ })).not.toBeChecked();
    scan(FIELD, "ISAS:LOCATION:1:id-A1");
    expect(
      screen.getAllByText("Tick the pallets that stand there."),
    ).toHaveLength(2);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("says why nothing happens when its label is read during a count", () => {
    const confirm = command(palletRefs.confirm);
    openPage("place/id-A1", {
      ...world,
      rules: { scanLabels: true },
      counting: ["A1"],
    });
    scan(FIELD, "ISAS:LOCATION:1:id-A1");
    expect(screen.getAllByText(/A1 is being counted/).length).toBeGreaterThan(
      1,
    );
    expect(confirm).not.toHaveBeenCalled();
  });

  it("confirms kept pallets and moved ones, one after the other", async () => {
    const confirm = command(palletRefs.confirm);
    const arrive = command(moveRefs.arrive);
    openPage("place/id-A1", {
      ...world,
      standing: [
        on("A1", pallet("1"), { state: "reserved", seat: { c: 0, l: 0 } }),
        on("A2", pallet("5"), { to: "A1" }),
      ],
    });
    expect(now.layer().arrows).toEqual([
      { from: "A2", to: "A1", kind: "underway" },
    ]);
    fireEvent.click(button("Mark 2 as placed"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(confirm.mock.calls[0]![0]).toMatchObject({ palletIds: ["1"] });
    expect(arrive.mock.calls[0]![0]).toMatchObject({ palletIds: ["5"] });
    expect(now.desk().picked.size).toBe(0);
  });

  it("lets somebody say that they stand elsewhere", () => {
    openPage("place/id-A1", world);
    fireEvent.click(button("Other spot"));
    expect(now.page()).toBe("put");
    expect([...now.desk().picked]).toEqual(["1", "2"]);
  });

  it("offers to put something there when nothing comes", () => {
    openPage("place/id-A2", world);
    fireEvent.click(button("Put pallets here"));
    expect(now.page()).toBe("fill/id-A2");
  });

  it("speaks Thai", () => {
    openPage("place/id-A1", world, { locale: "th" });
    expect(button("วางแล้ว 2 พาเลท")).toBeEnabled();
  });
});

describe("what could be put on a spot", () => {
  const world = {
    waiting: [
      pallet("1"),
      pallet("2"),
      pallet("3", { productId: "tea", h: 2_500 }),
      pallet("4", { h: null }),
    ],
  };

  it("lists the products that fit first", () => {
    openPage("fill/id-A1", world);
    const rows = within(
      screen.getByRole("region", { name: "Waiting pallets" }),
    ).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Stretch film2 pallets, 2 fit");
    expect(rows[1]).toHaveTextContent("Green teaP-3 is 2.5 m high.");
    fireEvent.click(button("Put here: Stretch film"));
    expect(now.page()).toBe("put/id-A1");
    expect([...now.desk().picked]).toEqual(["1", "2"]);
  });

  it("offers new pallets, and only to those who may add them", () => {
    const view = openPage("fill/id-A1", world);
    fireEvent.click(button("Add pallets"));
    expect(now.page()).toBe("addPallets/id-A1");
    view.unmount();
    openPage("fill/id-A1", world, { grants: ["stock.pallets.move"] });
    expect(screen.queryByRole("button", { name: "Add pallets" })).toBeNull();
  });

  it("says why nothing can go there", () => {
    openPage("fill/id-A1", { ...world, closed: { A1: "Leak" } });
    expect(screen.getByText("A1 is closed: Leak.")).toBeVisible();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("survives a spot that is gone", () => {
    openPage("fill/id-B9", world, { locale: "th" });
    expect(screen.getByText("ช่องนี้ไม่ได้อยู่ในอาคารนี้")).toBeVisible();
  });
});

describe("a spot for every pallet", () => {
  const world = {
    places: [place("A1"), place("A2"), place("A3")],
    waiting: [
      pallet("1"),
      pallet("2"),
      pallet("3", { productId: "tea" }),
      pallet("4", { h: null }),
    ],
  };

  it("reserves a spot for each group", async () => {
    const reserve = command(palletRefs.putAwayMany);
    openPage("batch", world);
    expect(screen.getByText("3 pallets on 2 spots")).toBeVisible();
    expect(
      screen.getByText("1 pallet has no size yet, so no spot can be found"),
    ).toBeVisible();
    fireEvent.click(button("Reserve for 3 pallets"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(reserve.mock.calls[0]![0].groups).toEqual([
      { locationId: "id-A1", palletIds: ["1", "2"] },
      { locationId: "id-A2", palletIds: ["3"] },
    ]);
    expect(now.message()).toBe("2 spots reserved for 3 pallets");
  });

  it("lets somebody change one group", async () => {
    const reserve = command(palletRefs.putAwayMany);
    openPage("batch", world);
    fireEvent.click(button(/^Change: 2 × Stretch film/));
    expect(now.page()).toBe("batch/1");
    expect(
      screen.getByRole("heading", { name: "Another spot for 2 pallets" }),
    ).toHaveFocus();
    act(() => {
      now.layer().onPick?.("A2", { additive: false, codes: ["A2"] });
    });
    expect(
      screen.getByText("Other pallets of this list go to A2."),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: /^A3/ }));
    fireEvent.click(button("Use A3"));
    await waitFor(() => expect(now.page()).toBe("batch"));
    expect(
      button(/^Change: 2 × Stretch film · A3 · Your choice/),
    ).toBeVisible();
    fireEvent.click(button("Reserve for 3 pallets"));
    await waitFor(() => expect(reserve).toHaveBeenCalledOnce());
    expect(reserve.mock.calls[0]![0].groups).toEqual([
      { locationId: "id-A3", palletIds: ["1", "2"] },
      { locationId: "id-A2", palletIds: ["3"] },
    ]);
  });

  it("takes only ticked pallets when there are some", () => {
    openPage("batch", world, { picked: ["3"] });
    expect(button("Reserve for 1 pallet")).toBeEnabled();
  });

  it("does not go on with other pallets when the ticked ones are placed", () => {
    openPage("batch", world, { picked: ["3"] });
    now.change({
      ...world,
      waiting: world.waiting.filter(({ id }) => id !== "3"),
    });
    expect(screen.queryByRole("button", { name: /^Reserve for/ })).toBeNull();
  });

  it("finds new spots when one is taken meanwhile", () => {
    openPage("batch", world);
    now.change({ ...world, closed: { A1: "Leak" } });
    expect(screen.queryByText(/To A1/)).toBeNull();
    expect(button("Reserve for 3 pallets")).toBeEnabled();
  });

  it("shows a refusal and speaks Thai", async () => {
    command(palletRefs.putAwayMany, refusal("PLACE_FULL", { place: "A1" }));
    openPage("batch", world, { locale: "th" });
    fireEvent.click(button("จองช่องให้ 3 พาเลท"));
    expect(await screen.findByText("ช่อง A1 เต็มแล้ว")).toBeVisible();
  });
});

describe("free up space", () => {
  const world = {
    places: [place("A1"), place("A2"), place("A3")],
    standing: [
      on("A1", pallet("1")),
      on("A2", pallet("2")),
      on("A2", pallet("3"), { seat: { c: 1, l: 0 } }),
    ],
  };

  it("plans one move and stays, or all of them", async () => {
    const plan = command(moveRefs.plan);
    openPage("tidy", world);
    expect(screen.getByText("1 move would empty 1 spot")).toBeVisible();
    expect(now.layer().arrows).toEqual([
      { from: "A1", to: "A2", kind: "planning" },
    ]);
    fireEvent.click(button("Plan move: A1 to A2"));
    await waitFor(() =>
      expect(now.message()).toBe(
        "Move planned for 1 × Stretch film from A1 to A2",
      ),
    );
    expect(now.page()).toBe("tidy");
    fireEvent.click(button("Plan the move"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(plan.mock.calls[1]![0].moves).toEqual([
      { palletId: "1", locationId: "id-A2" },
    ]);
  });

  it("explains when nothing can be combined", () => {
    openPage("tidy", { places: world.places });
    expect(screen.getByText("Nothing to combine")).toBeVisible();
    expect(screen.getByText(/change Suggested spot in Settings/)).toBeVisible();
  });
});
