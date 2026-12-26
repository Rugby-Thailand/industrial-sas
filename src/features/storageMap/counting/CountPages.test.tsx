import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { countRefs } from "@/lib/convex/stockApi";
import {
  command,
  count,
  COUNTER,
  now,
  openPage,
  place,
  refusal,
  serve,
  setUpCounting,
  written,
} from "../testing/counting";

setUpCounting();

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => userEvent.click(button(name));
const choose = (name: string | RegExp) =>
  userEvent.click(screen.getByRole("radio", { name }));
const isAt = (page: string) => waitFor(() => expect(now.page()).toBe(page));

describe("the list of counts", () => {
  const lists = (over: { open?: unknown[]; closed?: unknown[] } = {}) => {
    serve(countRefs.open, { items: over.open ?? [], more: false });
    serve(countRefs.closed, { items: over.closed ?? [], cursor: null });
  };

  it("says how fresh the stock is, and shows what is due", async () => {
    lists();
    openPage("counts", {
      world: { due: ["A1", "B1"], rules: { countEveryDays: 60 } },
    });
    expect(
      screen.getByRole("meter", {
        name: "1 of 3 spots with stock counted in the last 60 days",
      }),
    ).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByText("2 spots due")).toBeVisible();
    expect(screen.getByText("first A1, B1")).toBeVisible();
    expect(screen.getByText("No count is finished yet.")).toBeVisible();
    const light = "Light the spots that are due";
    await press(light);
    expect(button(light)).toHaveAttribute("aria-pressed", "true");
    expect(now.layer().filter?.places).toEqual(new Set(["A1", "B1"]));
    expect(now.layer().legend).toBe("The 2 lit spots are due for a count.");
    await press(light);
    expect(now.layer().filter).toBeUndefined();
    await press("Start a count");
    expect(now.page()).toBe("b1/countStart");
  });

  it("counts what is due with one press", async () => {
    lists();
    const start = command(countRefs.start);
    openPage("counts", { world: { due: ["B1", "A1"] } });
    await press("Count the 2 spots that waited longest");
    await isAt("b1/count/c1");
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: { kind: "DUE" },
        locationIds: ["id-A1", "id-B1"],
      }),
    );
  });

  it("leaves out spots of an open count from the due button", async () => {
    lists();
    const start = command(countRefs.start);
    const { unmount } = openPage("counts", {
      world: { due: ["A1", "B1"], counting: { A1: "WAITING" } },
    });
    expect(screen.getByText("2 spots due")).toBeVisible();
    await press("Count the spot that waited longest");
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: { kind: "DUE" },
          locationIds: ["id-B1"],
        }),
      ),
    );
    expect(now.page()).toMatch(/^b1\/count\/c1/);
    unmount();
    openPage("counts", {
      world: {
        due: ["A1", "B1"],
        counting: { A1: "WAITING", B1: "WAITING" },
      },
    });
    expect(screen.getByText("2 spots due")).toBeVisible();
    expect(screen.queryByRole("button", { name: /waited longest/ })).toBeNull();
  });

  it("goes on with a count, and opens what waits or is done", async () => {
    lists({
      open: [
        count({ counted: 1 }),
        count({
          id: "c2" as never,
          number: "C-000008",
          status: "REVIEW",
          scope: { kind: "BUILDING" },
          missing: 2,
          found: 1,
        }),
      ],
      closed: [
        count({
          id: "c3" as never,
          status: "DONE",
          scope: { kind: "PRODUCT", name: "Green tea" },
          approvedBy: { id: "u1", name: "Nok" },
          missing: 0,
          found: 0,
        }),
      ],
    });
    openPage("counts");
    expect(button(/^Area A/)).toHaveTextContent("1 of 2 spots counted");
    expect(screen.getByText("Started by Nok")).toBeVisible();
    expect(button(/^To approve/)).toHaveTextContent(
      "2 pallets missing · 1 pallet found",
    );
    await press(/^Done/);
    expect(screen.getByText("Counted and approved by Nok")).toBeVisible();
    await press(/^Spots with Green tea/);
    expect(now.page()).toBe("b1/countReview/c3");
    now.desk().open({ at: "counts" });
    await userEvent.click(
      await screen.findByRole("button", { name: "Continue counting: Area A" }),
    );
    expect(now.page()).toBe("b1/count/c1");
  });

  it("prints a sheet of what is due, without the numbers when they are hidden", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    lists();
    openPage("counts", { world: { rules: { blindCounts: true } } });
    await press("Print a count sheet");
    await waitFor(() => expect(print).toHaveBeenCalled());
    const sheet = document.querySelector<HTMLElement>("[data-print-root]")!;
    expect(sheet).toHaveTextContent("Count sheet");
    expect(sheet).toHaveTextContent("A1");
    expect(sheet).not.toHaveTextContent("In the system");
    window.dispatchEvent(new Event("afterprint"));
    await waitFor(() =>
      expect(document.querySelector("[data-print-root]")).toBeNull(),
    );
    print.mockRestore();
  });

  it("only looks without the right to count, also in Thai", () => {
    lists({ open: [count()] });
    openPage("counts", {
      world: { due: ["A1", "B1"] },
      rights: [],
      locale: "th",
    });
    expect(screen.queryByRole("button", { name: "เริ่มนับ" })).toBeNull();
    expect(screen.getByText("ถึงเวลานับ 2 ช่อง")).toBeVisible();
    expect(screen.queryByRole("button", { name: /ที่รอนานที่สุด/ })).toBeNull();
    expect(button(/พื้นที่ A/)).toBeVisible();
  });
});

describe("starting a count", () => {
  it("starts with what is due, and shows it on the map", async () => {
    const start = command(countRefs.start);
    openPage("countStart", { world: { due: ["B1", "A1"] } });
    expect(screen.getByRole("radio", { name: "Due" })).toBeChecked();
    expect(now.layer().filter?.places).toEqual(new Set(["A1", "B1"]));
    await press("Count 2 spots");
    await isAt("b1/count/c1");
    expect(start).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      scope: { kind: "DUE" },
      locationIds: ["id-A1", "id-B1"],
      blind: false,
      still: true,
    });
  });

  it("counts one product, one area or the whole building", async () => {
    const start = command(countRefs.start, refusal("NOTHING_TO_COUNT"));
    openPage("countStart/tea", { world: { due: [] } });
    expect(button("Count 1 spot")).toBeVisible();
    await press("Count 1 spot");
    expect(start).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scope: { kind: "PRODUCT", name: "Green tea" },
        locationIds: ["id-B1"],
      }),
    );
    await choose("Area");
    await press("Count 2 spots");
    expect(start).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scope: { kind: "AREA", name: "A" },
        locationIds: ["id-A1", "id-A2"],
      }),
    );
    await choose("Everything");
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Nothing moves" }),
    );
    await press("Count 3 spots");
    expect(start).toHaveBeenLastCalledWith(
      expect.objectContaining({ scope: { kind: "BUILDING" }, still: false }),
    );
  });

  it("takes spots from the map, also empty ones", async () => {
    const start = command(countRefs.start);
    openPage("countStart", { chosen: ["A1"], world: { due: [] } });
    // The page gives the map its next answer just after it draws, so each tap
    // waits for that. Without it the next tap can reach the answer before.
    const pick = (code: string) =>
      act(
        () =>
          void now.layer().onPick?.(code, { additive: false, codes: [code] }),
      );
    expect(button("Count 1 spot")).toBeVisible();
    pick("A3");
    await waitFor(() => expect(button("Count 2 spots")).toBeVisible());
    pick("A1");
    await waitFor(() => expect(button("Count 1 spot")).toBeVisible());
    pick("A3");
    await waitFor(() => expect(button("Count")).toBeVisible());
    await press("Count");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose at least one spot to count.",
    );
    pick("A3");
    await waitFor(() => expect(button("Count 1 spot")).toBeVisible());
    await press("Count 1 spot");
    // One spot is a count of that spot, which can be corrected at once.
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: { kind: "PLACE", name: "A3" },
        locationIds: ["id-A3"],
      }),
    );
    await isAt("b1/count/c1");
    expect(now.desk().chosen.size).toBe(0);
  });

  it("leaves out spots of another count", async () => {
    const start = command(countRefs.start);
    openPage("countStart", {
      world: { due: ["A1", "A2"], counting: { A1: "WAITING" } },
    });
    // What is due is due for somebody else already.
    expect(button("Count 1 spot")).toBeVisible();
    await choose("Area");
    expect(
      screen.getByText(
        "1 of these spots is in another count already. It is left out.",
      ),
    ).toBeVisible();
    await press("Count 1 spot");
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ locationIds: ["id-A2"] }),
    );
  });

  it("does not change its mind while the stock is read again", () => {
    openPage("countStart", { world: { due: ["A1"] } });
    const isDue = () => screen.getByRole("radio", { name: "Due" });
    expect(isDue()).toBeChecked();
    now.change({ due: [], loading: true });
    expect(isDue()).toBeChecked();
    now.change({ due: [] });
    expect(isDue()).toBeDisabled();
    expect(button("Count 3 spots")).toBeVisible();
  });

  it("keeps the number hidden when the setting says so", () => {
    openPage("countStart", {
      rights: COUNTER,
      world: { rules: { blindCounts: true } },
    });
    const box = screen.getByRole("checkbox", { name: "Hide our number" });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(
      screen.getByText("Only someone who approves counts can show it"),
    ).toBeVisible();
  });

  it("starts a large count in parts, and goes on after a refusal", async () => {
    const places = Array.from({ length: 650 }, (_, i) =>
      place(`C${String(i + 1).padStart(3, "0")}`, i * 2_000),
    );
    const standing = places.map(({ code }, i) => ({ id: `${i}`, on: code }));
    let answer: unknown = refusal("IN_ANOTHER_COUNT", {
      place: "C301",
      number: "C-000009",
    });
    const start = command(
      countRefs.start,
      ({ countId }: { countId?: string }) => (countId ? answer : written()),
    );
    openPage("countStart", { world: { places, standing, due: [] } });
    await choose("Everything");
    expect(screen.getByText("One count holds 600 spots.")).toBeVisible();
    await press("Count 600 spots");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "C301 is already in count C-000009.",
    );
    expect(start).toHaveBeenCalledTimes(2);
    expect(start.mock.calls[0]![0].locationIds).toHaveLength(300);
    expect(start.mock.calls[1]![0]).toMatchObject({ countId: "c1" });

    // The first part is in the count now, so the rest goes to the same one.
    answer = written();
    now.change({
      places,
      standing,
      due: [],
      counting: Object.fromEntries(
        places.slice(0, 301).map(({ code }) => [code, "WAITING" as const]),
      ),
    });
    await press("Count 300 spots");
    await isAt("b1/count/c1/id-C001");
    expect(start.mock.calls[2]![0]).toMatchObject({ countId: "c1" });
    expect((start.mock.calls[2]![0].locationIds as readonly string[])[0]).toBe(
      "id-C302",
    );
  });

  it("reads well in Thai", () => {
    openPage("countStart", { world: { due: ["A1", "B1"] }, locale: "th" });
    expect(button("นับ 2 ช่อง")).toBeVisible();
    expect(
      within(screen.getByRole("group", { name: "จะนับอะไร" })).getAllByRole(
        "radio",
      ),
    ).toHaveLength(5);
  });
});
