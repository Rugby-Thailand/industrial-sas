import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { countRefs, stockBoardRefs } from "@/lib/convex/stockApi";
import {
  answerCount,
  command,
  count,
  COUNTER,
  line,
  now,
  openPage,
  refusal,
  serve,
  setUpCounting,
  STANDING,
  written,
  type World,
} from "../testing/counting";

setUpCounting();

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => userEvent.click(button(name));
/** The address follows once the server has answered. */
const isAt = (page: string) => waitFor(() => expect(now.page()).toBe(page));
const number = () => screen.getByRole("textbox", { name: /How many pallets/ });
const scan = async (code: string) =>
  userEvent.type(
    screen.getByRole("textbox", { name: /^Scan/ }),
    `${code}{Enter}`,
  );

/** A server that closes a spot when the number is the one it has. */
function countServer(
  value: Parameters<typeof count>[0] = {},
  world: World = {},
) {
  let live = count(value);
  const left = new Map(live.lines.map((one) => [one.place, one.status]));
  const show = () => {
    now.change({ ...world, counting: Object.fromEntries(left) });
    serve(countRefs.get, answerCount(live));
  };
  const change = (id: string, over: object) => {
    live = {
      ...live,
      counted: [...left.values()].filter((s) => s === "COUNTED").length,
      lines: live.lines.map((one) =>
        one.locationId === id ? { ...one, ...over } : one,
      ),
    };
    show();
  };
  const done = (id: string, over: object = {}) => {
    left.set(id.slice(3), "COUNTED");
    change(id, { status: "COUNTED", ...over });
  };
  serve(countRefs.get, answerCount(live));
  const enter = command(
    countRefs.enter,
    ({ locationId, number }: { locationId: string; number: number }) => {
      const has = STANDING.filter(({ on }) => `id-${on}` === locationId).length;
      if (number === has) done(locationId, { firstNumber: number });
      else change(locationId, { firstNumber: number });
      return written();
    },
  );
  const mark = command(
    countRefs.mark,
    ({ locationId }: { locationId: string }) => {
      done(locationId);
      return written();
    },
  );
  /** Convex shows that a count is closed before it answers who closed it. */
  const closing =
    (status: "DONE" | "REVIEW" | "CANCELLED", over = {}) =>
    async () => {
      live = { ...live, status };
      left.clear();
      show();
      await new Promise((resolve) => setTimeout(resolve, 20));
      return written(over);
    };
  return {
    enter,
    mark,
    done,
    world: { ...world, counting: Object.fromEntries(left) } as World,
    finish: (...as: Parameters<typeof closing>) =>
      command(countRefs.finish, closing(...as)),
    cancel: () => command(countRefs.cancel, closing("CANCELLED")),
    /** Somebody else finished it. */
    close: () => {
      live = { ...live, status: "REVIEW" };
      show();
    },
  };
}

describe("counting spot by spot", () => {
  it("goes to the next spot when the number is right, and finishes", async () => {
    const server = countServer();
    const finish = server.finish("DONE", { historyId: "h1" });
    openPage("count/c1", { world: server.world });
    expect(now.page()).toBe("b1/count/c1/id-A1");
    expect(screen.getByRole("heading", { name: "Count A1" })).toBeVisible();
    expect(screen.getByText("Spot 1 of 2 · C-000007")).toBeVisible();
    expect(screen.getByText("In the system: 2 pallets.")).toBeVisible();

    await press("All 2 are here");
    await isAt("b1/count/c1/id-A2");
    expect(server.enter).toHaveBeenCalledWith({
      warehouseId: "w1",
      countId: "c1",
      locationId: "id-A1",
      number: 2,
    });
    expect(screen.getByText("Spot 2 of 2 · C-000007")).toBeVisible();

    await userEvent.type(number(), "1{Enter}");
    await isAt("b1/todo");
    expect(server.enter).toHaveBeenLastCalledWith(
      expect.objectContaining({ locationId: "id-A2", number: 1 }),
    );
    expect(finish).toHaveBeenCalledWith({ warehouseId: "w1", countId: "c1" });
    expect(now.message()).toBe(
      "Count C-000007 finished: 2 spots counted, everything as listed",
    );
  });

  it("stands in the panel itself, so its buttons stay on a small screen", () => {
    // The panel gives its page a height. Anything in between lets it grow, and
    // the last button is then below the end of the screen.
    const frame = () =>
      document.querySelector("[data-panel-body]")!.parentElement!;
    const { container } = openPage("count/c1", { world: countServer().world });
    expect(screen.getByRole("heading", { name: "Count A1" })).toBeVisible();
    expect(frame().parentElement).toBe(container);
  });

  it("asks for the pallets when the number differs", async () => {
    const server = countServer();
    server.finish("REVIEW");
    openPage("count/c1/id-A1", { world: server.world });
    await press("1");
    await press("Next");
    expect(screen.getByText("You counted 1, the system has 2.")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();

    // It says what is still open in place of a button that does nothing.
    await press("Save and next");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "2 pallets are not marked yet.",
    );
    const picture = screen.getByRole("button", { name: "P-000001 · Missing" });
    await userEvent.click(picture);
    expect(picture).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(picture);
    expect(picture).toHaveAttribute("aria-pressed", "false");
    // Un-tapping a missing pallet leaves it unmarked rather than silently "Here".
    const row = screen.getByRole("radiogroup", { name: "P-000001" });
    expect(within(row).getByRole("radio", { name: "Here" })).not.toBeChecked();
    expect(
      within(row).getByRole("radio", { name: "Missing" }),
    ).not.toBeChecked();
    await press("Save and next");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "2 pallets are not marked yet.",
    );
    await userEvent.click(within(row).getByText("Here"));
    await userEvent.click(
      within(screen.getByRole("radiogroup", { name: "P-000002" })).getByText(
        "Missing",
      ),
    );
    await press("Save and next");
    await isAt("b1/count/c1/id-A2");
    expect(server.mark).toHaveBeenCalledWith({
      warehouseId: "w1",
      countId: "c1",
      locationId: "id-A1",
      missing: ["2"],
      found: [],
    });
  });

  it("keeps the pallets still when the page scrolled between two taps", async () => {
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    const before = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "animate",
    );
    Object.defineProperty(Element.prototype, "animate", {
      configurable: true,
      value: animate,
    });
    let scrolled = 0;
    const measured = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(() => new DOMRect(0, -scrolled, 40, 40));
    try {
      const server = countServer();
      openPage("count/c1/id-A1", { world: server.world });
      await press("1");
      await press("Next");
      const picture = screen.getByRole("button", {
        name: "P-000001 · Missing",
      });
      await userEvent.click(picture);
      animate.mockClear();
      scrolled = 300;
      // Back to not marked: both pallets stand again, where they stood.
      await userEvent.click(picture);
      expect(picture).toHaveAttribute("aria-pressed", "false");
      expect(animate).not.toHaveBeenCalled();
    } finally {
      measured.mockRestore();
      if (before) Object.defineProperty(Element.prototype, "animate", before);
      else Reflect.deleteProperty(Element.prototype, "animate");
    }
  });

  it("notes a pallet of another spot and says where it is listed", async () => {
    const server = countServer({
      lines: [line("A1"), line("A2", { firstNumber: 2 })],
    });
    openPage("count/c1/id-A2", { world: server.world });
    await scan("5");
    expect(
      screen.getByText(
        "P-000005 is noted as found here. In the system it is on B1.",
      ),
    ).toBeVisible();
    // It stands under another one there, which has to be put right first.
    await scan("4");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "In the system P-000004 is on B1, under P-000005. Correct B1 first.",
    );
    await userEvent.clear(screen.getByRole("textbox", { name: /^Scan/ }));
    await scan("P-000003");
    expect(screen.getByText("P-000003 is here.")).toBeVisible();
    expect(screen.queryByText(/That makes/)).toBeNull();
    await press("Save and next");
    expect(server.mark).toHaveBeenCalledWith(
      expect.objectContaining({ missing: [], found: ["5"] }),
    );
  });

  it("looks up a pallet that another building has", async () => {
    const server = countServer({
      lines: [line("A1"), line("A2", { firstNumber: 2 })],
    });
    serve(stockBoardRefs.find, ({ code }: { code?: unknown }) =>
      code === "77"
        ? { kind: "pallet", id: "77", code: "P-000077", buildingId: "b2" }
        : null,
    );
    openPage("count/c1/id-A2", { world: server.world });
    await scan("77");
    expect(
      await screen.findByText(
        "P-000077 is noted as found here. In the system it is in Hall 2.",
      ),
    ).toBeVisible();
    await scan("88");
    expect(await screen.findByText("No pallet has the code 88.")).toBeVisible();
    await press("Remove P-000077");
    expect(screen.queryByText("Also found here")).toBeNull();
  });

  it("looks up a label that was read with the Thai keyboard on", async () => {
    const server = countServer({
      lines: [line("A1"), line("A2", { firstNumber: 2 })],
    });
    serve(stockBoardRefs.find, ({ code }: { code?: unknown }) =>
      code === "P-77"
        ? { kind: "pallet", id: "77", code: "P-77", buildingId: "b2" }
        : null,
    );
    openPage("count/c1/id-A2", { world: server.world });
    // P-77 on the keys of the Thai layout.
    await scan("ญขึึ");
    expect(
      await screen.findByText(
        "P-77 is noted as found here. In the system it is in Hall 2.",
      ),
    ).toBeVisible();
  });

  it("stays when a hand scanner reads a pallet of another building", async () => {
    const server = countServer({ lines: [line("A1"), line("A2")] });
    serve(stockBoardRefs.find, () => ({
      kind: "pallet",
      id: "77",
      code: "P-000077",
      buildingId: "b2",
    }));
    openPage("count/c1/id-A2", { world: server.world });
    const read = (code: string) => {
      let taken: boolean | undefined;
      act(() => void (taken = now.layer().onCode!(code)));
      return taken;
    };
    expect(read("ISAS:PALLET:1:77")).toBe(true);
    await waitFor(() =>
      expect(now.message()).toBe(
        "P-000077 is noted as found here. In the system it is in Hall 2.",
      ),
    );
    expect(now.page()).toBe("b1/count/c1/id-A2");
    // Words are looked for on the map.
    expect(read("film")).toBe(false);
  });

  it("keeps the number of a blind count hidden, on the page and on the map", async () => {
    const server = countServer({ blind: true });
    openPage("count/c1/id-A1", { world: server.world });
    expect(screen.queryByText(/In the system/)).toBeNull();
    expect(now.layer().hidden).toEqual(new Set(["A1", "A2"]));

    await press("Next");
    expect(server.enter).not.toHaveBeenCalled();
    expect(number()).toHaveAccessibleDescription(/Enter how many you see/);
    await userEvent.type(number(), "1{Enter}");
    // Now it differs, and the pallets of this spot may be seen.
    expect(
      await screen.findByText("You counted 1, the system has 2."),
    ).toBeVisible();
    expect(now.layer().hidden).toEqual(new Set(["A2"]));
  });

  it("scans a hidden spot without saying what should be there", async () => {
    const server = countServer({ blind: true });
    openPage("count/c1/id-A1", { world: server.world, rights: COUNTER });
    await press("Scan each pallet instead");
    expect(screen.queryByText("Should be here")).toBeNull();
    await scan("1");
    await scan("5");
    await press("Save 2 pallets");
    expect(server.mark).toHaveBeenCalledWith({
      warehouseId: "w1",
      countId: "c1",
      locationId: "id-A1",
      missing: [],
      found: [],
      seen: ["1", "5"],
      firstNumber: 2,
    });
  });

  it("walks where the map, a label or Skip says", async () => {
    const server = countServer();
    openPage("count/c1/id-A1", { world: server.world });
    const { layer } = now;
    expect(layer().route?.stops).toEqual(["A1", "A2"]);
    expect(layer().selected).toEqual(["A1"]);
    await press("Skip");
    expect(now.page()).toBe("b1/count/c1/id-A2");
    const pick = { additive: false, codes: ["A1"] };
    expect(layer().onPick?.("A1", pick)).toBe(true);
    await isAt("b1/count/c1/id-A1");
    layer().onPick?.("B1", { additive: false, codes: ["B1"] });
    await waitFor(() =>
      expect(now.message()).toBe(
        "This spot is not one of those still to count.",
      ),
    );
    expect(layer().onCode?.("ISAS:LOCATION:1:id-A2")).toBe(true);
    await isAt("b1/count/c1/id-A2");
    expect(layer().onCode?.("something else")).toBe(false);
  });

  it("says when somebody else was faster", async () => {
    const server = countServer();
    openPage("count/c1/id-A1", { world: server.world });
    server.done("id-A1", { by: { id: "u2", name: "Lek" } });
    expect(screen.getByText("Lek has counted this spot.")).toBeVisible();
    await press("Next spot");
    expect(now.page()).toBe("b1/count/c1/id-A2");
    server.close();
    await press("See the count");
    expect(now.page()).toBe("b1/countReview/c1");
  });

  it("goes on after a stop, with what was marked before", async () => {
    const server = countServer({
      lines: [line("A1", { firstNumber: 1 }), line("A2")],
    });
    openPage("count/c1/id-A1", { world: server.world });
    await scan("1");
    await press("Stop for now");
    expect(now.message()).toBe("2 spots left. The count is kept under Counts.");
    await isAt("b1/todo");
    now.desk().open({ at: "count", id: "c1", tab: "id-A1" });
    expect(
      await screen.findByRole("radiogroup", { name: "P-000001" }),
    ).toBeVisible();
    expect(
      within(screen.getByRole("radiogroup", { name: "P-000001" })).getByRole(
        "radio",
        { name: "Here" },
      ),
    ).toBeChecked();
  });

  it("shows why a number was refused", async () => {
    const server = countServer();
    command(countRefs.enter, refusal("COUNTED_ALREADY", { place: "A1" }));
    openPage("count/c1/id-A1", { world: server.world });
    await press("Empty");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A1 is already counted.",
    );
  });

  it("corrects one spot at once, or hands it on", async () => {
    const server = countServer({
      scope: { kind: "PLACE", name: "A2" },
      places: 1,
      lines: [line("A2")],
    });
    server.finish("REVIEW");
    openPage("count/c1/id-A2", { world: server.world, rights: COUNTER });
    expect(screen.queryByText(/Spot 1 of/)).toBeNull();
    expect(button("Cancel this count")).toBeVisible();
    await press("It is here");
    await isAt("b1/todo");
    expect(now.message()).toBe(
      "Counted. Someone who approves counts looks at the differences next.",
    );
  });

  it("cancels the count of one spot, and says so", async () => {
    const server = countServer({
      scope: { kind: "PLACE", name: "A2" },
      places: 1,
      lines: [line("A2")],
    });
    const cancel = server.cancel();
    openPage("count/c1/id-A2", { world: server.world });
    await press("Cancel this count");
    await isAt("b1/todo");
    expect(cancel).toHaveBeenCalledWith({ warehouseId: "w1", countId: "c1" });
    expect(now.message()).toBe("Count C-000007 cancelled");
  });

  it("reads well in Thai", async () => {
    const server = countServer({ blind: true });
    openPage("count/c1/id-A1", { world: server.world, locale: "th" });
    expect(screen.getByRole("heading", { name: "นับช่อง A1" })).toBeVisible();
    expect(screen.getByText("ช่องที่ 1 จาก 2 · C-000007")).toBeVisible();
    await press("ว่าง");
    expect(await screen.findByText("คุณนับได้ 0 แต่ในระบบมี 2")).toBeVisible();
  });

  it("needs the right to count", () => {
    openPage("count/c1", { rights: [] });
    expect(screen.getByText("You cannot count here")).toBeVisible();
  });
});
