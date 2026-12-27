import {
  answer,
  calls,
  openPage,
  pallet,
  refuse,
  resetServer,
} from "../testing/work";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { CODE } from "../../../../convex/model/authorization/featureRegistry";

beforeEach(resetServer);
const press = (name: RegExp | string) =>
  userEvent.click(screen.getByRole("button", { name }));
const tick = (code: string) =>
  screen.getByRole("checkbox", { name: new RegExp(`^${code}`) });
const A1 = { at: "spot", id: "id-A1" } as const;

describe("one spot", () => {
  it("ticks from the top of a stack and moves what is ticked", async () => {
    const seen = openPage(A1);
    expect(screen.getByText("3 of 4 pallets")).toBeVisible();
    expect(tick("P-low")).toBeDisabled();
    expect(screen.getByText("Under P-top")).toBeVisible();
    await userEvent.click(tick("P-top"));
    await userEvent.click(tick("P-low"));
    expect(screen.getByText("2 picked")).toBeVisible();
    await press("Move 2 pallets");
    expect(seen.opened).toEqual([{ at: "move" }]);
    expect([...seen.desk.picked]).toEqual(["top", "low"]);
  });

  it("ticks on the map by the same rules", () => {
    const seen = openPage(A1);
    const click = (palletId: string) => {
      let used: boolean | undefined;
      act(() => {
        used = seen.layer.onPick?.("A1", {
          additive: false,
          palletId,
          codes: ["A1"],
        });
      });
      return used;
    };
    expect(click("low")).toBe(true);
    expect(seen.desk.picked.size).toBe(0);
    expect(screen.getByText(/Take P-top first/)).toBeVisible();
    click("top");
    expect([...seen.desk.picked]).toEqual(["top"]);
    // Another spot is not for this page.
    expect(seen.layer.onPick?.("A2", { additive: false, codes: ["A2"] })).toBe(
      false,
    );
  });

  it("does not ship what is on hold", async () => {
    openPage(A1, {
      stock: [{ id: "h", at: "A1", pallet: { hold: "DAMAGED" } }],
    });
    await userEvent.click(tick("P-h"));
    expect(screen.getByRole("button", { name: /Ship out/ })).toBeDisabled();
    expect(screen.getByText(/end the hold first/)).toBeVisible();
    await press("End hold");
    expect(calls[0]).toMatchObject({
      name: "stock/handling:hold",
      args: { palletIds: ["h"], reason: "", on: false },
    });
  });

  it("says who started the count that keeps it as it is", () => {
    answer("stock/handling:place", {
      problems: [],
      history: [],
      counting: { number: "C-000012", startedBy: { name: "Nok" } },
    });
    openPage(A1, {
      marks: {
        counting: [
          {
            placeId: "id-A1",
            countId: "c1",
            status: "WAITING",
            still: true,
            blind: false,
          },
        ],
      },
    });
    expect(screen.getByText("Count C-000012, started by Nok.")).toBeVisible();
  });

  it("opens a closed spot again", async () => {
    openPage(A1, { settings: [{ placeId: "id-A1", closed: "Wet floor" }] });
    expect(
      screen.getByRole("button", { name: "Put pallets here" }),
    ).toBeDisabled();
    await press("Open again");
    expect(calls[0]).toMatchObject({
      name: "stock/placeSettings:save",
      args: { locationIds: ["id-A1"], set: { closedReason: null } },
    });
    expect(await screen.findByText("A1 opened again")).toBeVisible();
  });

  it("starts a count of this spot and opens it", async () => {
    const seen = openPage(A1);
    await press("Count");
    expect(calls[0]).toEqual({
      name: "stock/counts:startOne",
      args: { warehouseId: "warehouse", locationId: "id-A1" },
    });
    await waitFor(() =>
      expect(seen.opened).toEqual([{ at: "count", id: "made", tab: "id-A1" }]),
    );
  });

  it.each([
    ["everywhere", true, false],
    ["in this count", false, true],
  ])("hides the pallets from who counts without numbers %s", (_, rule, own) => {
    const counting = [
      {
        placeId: "id-A1",
        countId: "c1",
        status: "WAITING",
        still: true,
        blind: own,
      },
    ];
    const seen = openPage(A1, {
      marks: { counting },
      rules: { blindCounts: rule },
      rights: [CODE.stock.countStock],
    });
    expect(screen.queryByText("P-top")).toBeNull();
    expect(screen.getByText(/hidden until/)).toBeVisible();
    expect(seen.layer.hidden).toEqual(new Set(["A1"]));
    expect(
      screen.getByRole("button", { name: "Continue count" }),
    ).toBeVisible();
  });

  it("goes to another level of the bay", async () => {
    const seen = openPage({ at: "spot", id: "id-R1-1" });
    await userEvent.click(screen.getByRole("radio", { name: "2" }));
    expect(seen.opened).toEqual([{ at: "spot", id: "id-R1-2" }]);
  });

  it("shows what happened here, and reports a problem", async () => {
    answer("stock/handling:place", {
      problems: [
        { id: "p1", reason: "DAMAGED", text: "Torn", by: { name: "Nok" } },
      ],
      history: [
        {
          id: "h1",
          at: Date.now(),
          by: { name: "Nok" },
          text: {
            key: "pallets.placed",
            values: {
              pallets: 1,
              products: 1,
              product: "Film",
              places: 1,
              place: "A1",
            },
          },
          lines: [],
        },
      ],
    });
    const seen = openPage(A1);
    expect(screen.queryByText("1 × Film put on A1")).toBeNull();
    await press(/^Latest changes/);
    expect(screen.getByText("1 × Film put on A1")).toBeVisible();
    await press("Settle");
    await act(async () => seen.desk.back());
    await press("Report a problem");
    expect(seen.opened).toEqual([
      { at: "settle", id: "p1" },
      { at: "problem", id: "id-A1", tab: "spot" },
    ]);
  });

  it("says when a spot is gone", () => {
    openPage({ at: "spot", id: "nothing" });
    expect(screen.getByText("This spot is not here")).toBeVisible();
  });
});

const NOBODY = { name: "" };
const page = (id: string, extra: object = {}) => ({
  pallet: pallet(id),
  state: "stored",
  buildingId: "house",
  product: { id: "film", name: "Film", condition: "", unit: "pcs" },
  added: { at: 0, by: NOBODY },
  place: { id: "id-A1", code: "A1", floor: 1, buildingId: "house" },
  onTop: [],
  problems: [],
  ...extra,
});

describe("one pallet", () => {
  const open = (extra: object = {}, id = "top") => {
    answer("stock/handling:pallet", page(id, extra));
    return openPage({ at: "pallet", id });
  };

  it("ships and moves a pallet that stands free", async () => {
    const seen = open();
    expect(screen.getByRole("heading", { name: "P-top" })).toBeVisible();
    await press("Move");
    expect(seen.opened).toEqual([{ at: "move" }]);
    expect([...seen.desk.picked]).toEqual(["top"]);
  });

  it("moves what stands on it first", async () => {
    const seen = open({ onTop: [{ id: "top", code: "P-top" }] }, "low");
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
    await press("Move it");
    expect([...seen.desk.picked]).toEqual(["top"]);
  });

  it("goes on with a move, and says why when it cannot", async () => {
    refuse("stock/moves:putBack", "PLACE_BEING_COUNTED", { place: "A1" });
    open({
      move: {
        id: "m",
        state: "moving",
        from: { id: "id-A1", code: "A1" },
        to: { id: "id-A2", code: "A2" },
        by: NOBODY,
        since: 0,
      },
    });
    expect(screen.getByText("Picked up, going to A2")).toBeVisible();
    await press("Put back");
    expect(calls[0]).toMatchObject({
      name: "stock/moves:putBack",
      args: { palletIds: ["top"] },
    });
    expect(await screen.findByText(/A1.*count|count.*A1/i)).toBeVisible();
  });

  it("goes to the building it is in", async () => {
    const seen = open({ buildingId: "other" });
    expect(screen.queryByRole("button", { name: "Move" })).toBeNull();
    await press("Go to Other house");
    expect(seen.opened).toEqual([{ at: "pallet", id: "top" }]);
    expect(seen.options).toEqual([{ buildingId: "other" }]);
  });

  it("names the job of a pallet, whose pieces are taken off like others", async () => {
    const job = { id: "j1", number: "FO-1", no: 3, shares: [] };
    const seen = open({ job });
    expect(
      screen.getByRole("link", { name: "FO-1, pallet 3" }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("/storage-map/jobs?job=j1"),
    );
    await press("Take pieces off");
    expect(seen.opened).toEqual([{ at: "pieces", id: "top" }]);
  });

  it("names every job that shares a pallet, with its pieces", () => {
    const share = (id: string, number: string, no: number, pieces: number) => ({
      ...{ id, number, no, pieces, deliveryOn: "2026-12-28" },
    });
    const shares = [share("j1", "FO-1", 3, 60), share("j2", "FO-2", 1, 40)];
    open({ job: { ...shares[0]!, shares } });
    for (const [name, id, pieces] of [
      ["FO-1, pallet 3", "j1", "60"],
      ["FO-2, pallet 1", "j2", "40"],
    ] as const) {
      const link = screen.getByRole("link", { name });
      expect(link).toHaveAttribute(
        "href",
        expect.stringContaining(`/storage-map/jobs?job=${id}`),
      );
      expect(link.closest("li")).toHaveTextContent(pieces);
    }
  });

  it("finds a missing pallet again", async () => {
    const seen = open({ state: "missing", place: undefined });
    await press("Found it");
    expect(seen.opened).toEqual([{ at: "found", id: "top" }]);
  });

  it("says what is wrong with a pallet", async () => {
    open({
      pallet: pallet("top", { hold: "DAMAGED", expires: "2026-12-01" }),
    });
    expect(screen.getByText(/On hold: Damaged/)).toBeVisible();
    expect(screen.getByText(/^Expired/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Ship out" })).toBeDisabled();
  });

  it("releases a cancelled block on a page that asks why", async () => {
    const block = { hold: "CANCELLED_BLOCK" };
    answer(
      "stock/handling:pallet",
      page("top", { pallet: pallet("top", block) }),
    );
    const stock = [{ id: "top", at: "A1", pallet: block }];
    const start = { at: "pallet", id: "top" } as const;
    const seen = openPage(start, { stock });
    await press("End hold");
    expect(seen.opened).toEqual([{ at: "hold", tab: "release" }]);
    expect([...seen.desk.picked]).toEqual(["top"]);
    expect(calls).toEqual([]);
    cleanup();
    // Everybody else sees who can.
    openPage(start, { stock, rights: [CODE.stock.handleGoods] });
    expect(
      screen.getByText("Only somebody who may approve can release it."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "End hold" })).toBeNull();
  });

  it("is on a truck that is being filled, and leads to it", () => {
    open({
      shipment: {
        ...{ id: "t1", number: "S-000009", leavesOn: "2026-12-28" },
        ...{ loading: true, loaded: true },
      },
    });
    expect(
      screen.getByText("On a truck that is being filled now"),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Open" })).toHaveAttribute(
      "href",
      expect.stringContaining("load?truck=t1"),
    );
  });

  it("speaks Thai", () => {
    answer("stock/handling:pallet", page("top"));
    openPage({ at: "pallet", id: "top" }, { locale: "th" });
    expect(
      within(screen.getByText("ช่อง").closest("dl")!).getByText("A1"),
    ).toBeVisible();
  });
});
