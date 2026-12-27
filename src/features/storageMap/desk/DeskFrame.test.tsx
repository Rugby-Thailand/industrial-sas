/**
 * The frame around the pages: what a scan, a click on the map, Enter, Escape
 * and Back do, with the real address and the real question about unsaved work.
 * Only the drawing is a stand-in.
 */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
// First, so that its stand-ins are there before the desk is loaded.
import {
  command,
  DeskProbe,
  now,
  on,
  openDesk,
  pallet,
  place,
  query,
  setUpPlacing,
  type World,
} from "../testing/placing";
import {
  historyRefs,
  placeSettingsRefs,
  stockBoardRefs,
} from "@/lib/convex/stockApi";
import { NumberBox } from "@/features/storageKit";
import type { StorageMapCanvasProps } from "../engine/StorageMapCanvas";
import { ProductPicker } from "../parts/ProductPicker";
import { TaskFoot } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useDesk, useMapLayer } from "./DeskContext";
import { DeskLayout } from "./DeskLayout";
import { DeskMessage } from "./DeskMessage";
import { DeskSearchProvider } from "./DeskSearch";
import type { MapLayer } from "./mapLayers";
import { PanelPage } from "./PanelPage";

let map: StorageMapCanvasProps;
const mapKeys = vi.fn();
vi.mock("../engine/StorageMapCanvas", () => ({
  StorageMapCanvas: function Map(props: StorageMapCanvasProps) {
    map = props;
    return (
      <canvas
        data-testid="map"
        tabIndex={0}
        onKeyDown={({ key }) => mapKeys(key)}
      />
    );
  },
}));
vi.mock("./DeskPanel", () => ({ DeskPanel: Panel }));

function Panel() {
  const { page } = useDesk();
  return (
    <section data-desk-panel="">
      <Page key={`${page.at}/${page.id ?? ""}`} />
      <DeskMessage />
    </section>
  );
}
function Page() {
  const { page } = useDesk();
  if (page.at === "limits") return <Form />;
  if (page.at === "settings") return <Trying />;
  return (
    <PanelPage
      title={`Page ${page.at}`}
      {...(page.at === "spot" ? { parent: { at: "stock" } } : {})}
    >
      <button type="button">Row {page.at}</button>
      <button type="button">Second {page.at}</button>
    </PanelPage>
  );
}
/** Rules and sizes that are typed but not saved. */
const typed: MapLayer = {
  rules: { fullPercent: 40 },
  layout: {
    ...({ w: 9_000, d: 5_000, h: 3_000 } as const),
    floors: [{ n: 1 }] as never,
    places: [place("FG1-A1", { w: 5_200 })],
    areas: [],
    racks: [],
    signs: [],
  },
};
function Trying() {
  const [on, setOn] = useState(false);
  useMapLayer(on ? typed : null);
  return (
    <button type="button" onClick={() => setOn(!on)}>
      Try
    </button>
  );
}
function Form() {
  const { warehouseId } = useDesk();
  const [high, setHigh] = useState<number | null>(2);
  const [why, setWhy] = useState("");
  const [product, setProduct] = useState<string | null>(null);
  const task = useStockTask(placeSettingsRefs.save, {
    dirty: high !== 2 || why !== "",
  });
  return (
    <PanelPage
      title="Limits"
      parent={{ at: "stock" }}
      foot={<TaskFoot task={task} label="Save" />}
      onSubmit={() =>
        task.send({ warehouseId, high, why } as never, "Limits saved.")
      }
    >
      <NumberBox label="High" value={high} onChange={setHigh} />
      <input
        aria-label="Why"
        value={why}
        onChange={(event) => setWhy(event.target.value)}
      />
      <ProductPicker
        label="Product"
        value={product}
        onValueChange={setProduct}
      />
    </PanelPage>
  );
}

const world: World = {
  places: [place("FG1-A1"), place("FG1-A2"), place("FG1-B7")],
  standing: [on("FG1-A1", pallet("1")), on("FG1-A2", pallet("2"))],
  waiting: [pallet("9", { code: "P-000009" })],
};
const show = (search = "", stock: World = world) =>
  openDesk(
    <DeskSearchProvider>
      <DeskProbe />
      <DeskLayout />
    </DeskSearchProvider>,
    stock,
    { search },
  );

let clock = 10_000;
function press(target: Element, key: string, wait: number) {
  clock += wait;
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, "timeStamp", { value: clock });
  act(() => void target.dispatchEvent(event));
  const typed = event.key.length === 1 && !event.defaultPrevented;
  if (typed && target instanceof HTMLInputElement && target.type !== "radio")
    fireEvent.change(target, { target: { value: target.value + key } });
  return event;
}
/** What a hand scanner does: letters 5 ms apart, with Shift before capitals. */
function gun(code: string, target: Element = document.body) {
  [...code].forEach((letter, i) => {
    const gap = i ? 5 : 500;
    if (/[A-Z]/.test(letter)) {
      press(target, "Shift", gap);
      press(target, letter, 2);
    } else press(target, letter, gap);
  });
  return press(target, "Enter", 5);
}
const search = () => screen.getByRole("searchbox", { name: /Search or scan/ });
/** Whether to leave without saving. */
const question = () =>
  screen.queryByRole("dialog", { name: "Discard changes?" });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const high = () => screen.getByRole("textbox", { name: "High" });
/** Pallets and spots of other buildings, by the text the server is asked. */
const elsewhere = (known: Record<string, unknown>) => {
  const asked = vi.fn();
  query(stockBoardRefs.find, ({ code }) => {
    asked(code);
    return { ok: true, value: known[code as string] ?? null };
  });
  return asked;
};

setUpPlacing();
beforeEach(() => {
  mapKeys.mockClear();
  elsewhere({});
});

describe("saving a form", () => {
  it("writes once and leaves without asking about what was just saved", async () => {
    const saved = command(placeSettingsRefs.save);
    show("?at=limits&id=id-FG1-A1");
    fireEvent.change(high(), { target: { value: "3" } });
    fireEvent.click(button("Save"));
    await waitFor(() => expect(now.page()).toBe("stock"));
    expect(question()).toBeNull();
    expect(saved).toHaveBeenCalledTimes(1);
    expect(now.message()).toBe("Limits saved.");
  });

  it("is not sent while a number cannot be read", () => {
    const saved = command(placeSettingsRefs.save);
    show("?at=limits&id=id-FG1-A1");
    act(() => high().focus());
    fireEvent.change(high(), { target: { value: "1,2000" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(button("Save"));
    expect(saved).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Type a whole number");
    expect(high()).toHaveValue("1,2000");
  });
});

describe("the map behind an open form", () => {
  it("leaves spots and pallets as they were until leaving is allowed", async () => {
    show("?at=limits");
    act(() => {
      now.desk().setChosen(new Set(["id-FG1-A1"]));
      now.desk().setPicked(new Set(["1"]));
    });
    fireEvent.change(high(), { target: { value: "3" } });
    act(() => map.onSelectArea?.(["FG1-A2", "FG1-B7"]));
    await waitFor(() => expect(question()).not.toBeNull());
    fireEvent.click(button("Keep editing"));
    await waitFor(() => expect(question()).toBeNull());
    expect([...now.desk().chosen]).toEqual(["id-FG1-A1"]);

    act(() => map.onPick?.("FG1-A2", { additive: false, codes: ["FG1-A2"] }));
    await waitFor(() => expect(question()).not.toBeNull());
    expect([...now.desk().picked]).toEqual(["1"]);
    fireEvent.click(button("Discard changes"));
    await waitFor(() => expect(now.page()).toBe("spot/id-FG1-A2"));
    expect([...now.desk().picked]).toEqual([]);
  });
});

describe("a hand scanner", () => {
  it("opens the spot from a number box, without sending the form", async () => {
    const saved = command(placeSettingsRefs.save);
    show("?at=limits&id=id-FG1-A1");
    gun("FG1-A2", high());
    await waitFor(() => expect(now.page()).toBe("spot/id-FG1-A2"));
    expect(saved).not.toHaveBeenCalled();
    expect(question()).toBeNull();
  });

  it("restores a number box after a scan with capitals", () => {
    show("?at=limits&id=id-FG1-A1");
    const box = high();
    act(() => box.focus());
    gun("P-999999", box);
    expect(box).toHaveValue("2");
  });

  it("ignores a stale letter typed earlier before a scan", () => {
    show();
    press(document.body, "x", 500);
    gun("FG1-A1");
    expect(now.page()).toBe("spot/id-FG1-A1");
  });

  it("does not navigate when unmounted before an elsewhere lookup answers", async () => {
    let answer!: (value: unknown) => void;
    query(
      stockBoardRefs.find,
      () => new Promise((resolve) => (answer = resolve)),
    );
    const { unmount } = show();
    gun("FAR-1");
    unmount();
    await act(async () => {
      answer({
        ok: true,
        value: { kind: "place", id: "far", buildingId: "b2", code: "FAR-1" },
      });
    });
    expect(window.location.search).toBe("");
  });

  it("types into a text field, and still does not send its form", () => {
    const saved = command(placeSettingsRefs.save);
    show("?at=limits&id=id-FG1-A1");
    const why = screen.getByRole("textbox", { name: "Why" });
    expect(gun("LOT-77", why).defaultPrevented).toBe(true);
    expect(why).toHaveValue("LOT-77");
    expect(saved).not.toHaveBeenCalled();
    // A person's Enter is slower, and is left to the form.
    expect(press(why, "Enter", 400).defaultPrevented).toBe(false);
  });

  it("works while a switch of the map has the focus", () => {
    show();
    gun("FG1-A1", screen.getByRole("radio", { name: "3D" }));
    expect(now.page()).toBe("spot/id-FG1-A1");
  });

  it("does not move the map with the letters of a code", () => {
    show();
    gun("FG1-A1", screen.getByTestId("map"));
    expect(mapKeys.mock.calls.filter(([key]) => key !== "Shift")).toEqual([
      ["F"],
    ]);
    press(screen.getByTestId("map"), "-", 400);
    expect(mapKeys).toHaveBeenLastCalledWith("-");
  });

  it("is read with the Thai keyboard on", () => {
    show();
    gun("โฌๅขฤๅ");
    expect(now.page()).toBe("spot/id-FG1-A1");
  });

  it("finds the printed label of a pallet that waits for a spot", () => {
    show();
    gun("ISAS:PALLET:1:9");
    expect(now.page()).toBe("pallet/9");
  });

  it("asks for the whole label of another building and goes there", async () => {
    const label = "ISAS:LOCATION:1:far";
    const asked = elsewhere({
      [label]: { kind: "place", id: "far", buildingId: "b2", code: "PD-1" },
    });
    show();
    gun(label);
    await waitFor(() => expect(now.page()).toBe("spot/far"));
    expect(asked).toHaveBeenCalledWith(label);
    expect(now.desk().building.id).toBe("b2");
  });

  it("says that nothing has the code, also on a form and after a search", async () => {
    elsewhere({
      "FG9-L04": {
        kind: "place",
        id: "far",
        buildingId: "b2",
        code: "FG9-L04",
      },
    });
    show();
    fireEvent.change(search(), { target: { value: "FG9-L04" } });
    await waitFor(() => expect(now.page()).toBe("results"));
    gun("P-999999");
    await waitFor(() =>
      expect(now.message()).toBe("No spot or pallet has the code P-999999."),
    );
    expect(now.desk().building.id).toBe("b1");

    act(() => now.desk().open({ at: "limits" }));
    gun("NOPE-1");
    await waitFor(() =>
      expect(now.message()).toBe("No spot or pallet has the code NOPE-1."),
    );
    expect(now.page()).toBe("limits");
  });
});

describe("Enter in the search box", () => {
  const enter = (text: string) => {
    fireEvent.change(search(), { target: { value: text } });
    fireEvent.keyDown(search(), { key: "Enter" });
  };
  it("goes from one match to the next and round again", () => {
    show();
    enter("film");
    expect(now.page()).toBe("spot/id-FG1-A1");
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(now.page()).toBe("spot/id-FG1-A2");
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(now.page()).toBe("spot/id-FG1-A1");
  });
  it("opens a spot by the short name on the map", () => {
    show();
    enter("b7");
    expect(now.page()).toBe("spot/id-FG1-B7");
    expect(search()).toHaveValue("");
  });
  it("takes what stands in the box before it is drawn", () => {
    show();
    act(() => enter("b7"));
    expect(now.page()).toBe("spot/id-FG1-B7");
  });
});

describe("selecting several spots", () => {
  const codes = () => [...now.desk().chosen].map((id) => id.slice(-2));
  it("adds every box to what is selected, and a box over nothing takes nothing", async () => {
    show();
    fireEvent.click(button("Select several spots"));
    expect(screen.getByText(/draw a box/)).toBeVisible();
    act(() => map.onSelectArea?.(["FG1-A1"]));
    act(() => map.onSelectArea?.(["FG1-A2", "FG1-A1"]));
    act(() => map.onSelectArea?.([]));
    act(() => map.onPick?.(null, { additive: true, codes: [] }));
    // Going back would take a moment.
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(now.page()).toBe("spots");
    expect(codes()).toEqual(["A1", "A2"]);
    act(() => map.onPick?.("FG1-A1", { additive: true, codes: ["FG1-A1"] }));
    expect(codes()).toEqual(["A2"]);
  });
  it("starts with the spot that is open", () => {
    show("?at=spot&id=id-FG1-B7");
    act(() => map.onPick?.("FG1-A1", { additive: true, codes: ["FG1-A1"] }));
    expect(now.page()).toBe("spots");
    expect(codes()).toEqual(["B7", "A1"]);
  });
});

describe("the tools and what the map says", () => {
  it("tells how to measure, where the pointer is, and stops with Escape", () => {
    show("?at=spot&id=id-FG1-A1");
    fireEvent.click(button("Measure"));
    expect(screen.getByText(/Tap two points/)).toBeVisible();
    act(() =>
      map.onMeasure?.({ points: [[1, 2]], metres: 3.5, cursor: [4.25, 2] }),
    );
    expect(screen.getByText(/x 4\.25 m, y 2\.00 m/)).toBeVisible();
    act(() =>
      map.onMeasure?.({
        points: [
          [1, 2],
          [4.5, 2],
        ],
        metres: 3.5,
        cursor: null,
      }),
    );
    expect(screen.getByText(/3\.50 m\. Tap again/)).toBeVisible();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(map.tool).toBeNull();
    expect(now.page()).toBe("spot/id-FG1-A1");
  });

  it("leaves a tool on when Escape closes a menu", () => {
    show("?at=spot&id=id-FG1-A1");
    fireEvent.click(button("Measure"));
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.append(menu);
    onTestFinished(() => menu.remove());
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(map.tool).toBe("measure");
  });

  it("toggles Settings off when pressed again", async () => {
    show();
    const settings = button("Settings");
    fireEvent.click(settings);
    expect(now.page()).toBe("settings");
    expect(settings).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(settings);
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(settings).toHaveAttribute("aria-pressed", "false");
  });

  it("does not call spots empty while the pallets are coming in", () => {
    show("?at=spot&id=id-FG1-A1", { ...world, loading: true });
    expect(screen.getByText("Loading the stock…")).toBeVisible();
    expect(screen.queryByRole("group", { name: "Show only" })).toBeNull();
    expect(map.facts).toEqual([]);
    now.change(world);
    expect(screen.queryByText("Loading the stock…")).toBeNull();
    expect(map.facts).toEqual(["FG1-A1: 1 of 4 pallets"]);
  });
});

describe("finding the way back", () => {
  it.each([
    ["Escape", () => fireEvent.keyDown(document.body, { key: "Escape" })],
    ["Cancel", () => fireEvent.click(button("Cancel"))],
    ["Back", () => fireEvent.click(button("Back"))],
  ])("%s goes to the page above after a direct link", (_name, leave) => {
    show("?at=limits&id=id-FG1-A1");
    leave();
    expect(now.page()).toBe("stock");
  });

  it("puts the focus back on what was opened", () => {
    show("?at=stock");
    const second = button("Second stock");
    second.focus();
    act(() => now.desk().open({ at: "spot", id: "id-FG1-A1" }));
    expect(screen.getByRole("heading", { name: "Page spot" })).toHaveFocus();
    act(() => now.desk().open({ at: "stock" }));
    expect(button("Second stock")).toHaveFocus();
  });

  it("starts the size of the map from what is seen", () => {
    show("?at=limits");
    const grip = () => screen.getByRole("separator");
    expect(grip()).toHaveAttribute("aria-valuenow", "20");
    fireEvent.keyDown(grip(), { key: "ArrowDown" });
    expect(grip()).toHaveAttribute("aria-valuenow", "25");
  });

  it("makes the map small or large with a tap, and follows a finger", () => {
    show("?at=stock");
    const grip = screen.getByRole("separator");
    grip.setPointerCapture = () => undefined;
    Object.defineProperty(grip.parentElement!, "clientHeight", { value: 500 });
    const tap = (to = 100) => {
      const was = grip.getAttribute("aria-valuenow")!;
      fireEvent.pointerDown(grip, { clientY: 100 });
      fireEvent.pointerMove(grip, { clientY: to });
      fireEvent.pointerUp(grip, { clientY: to });
      // Nothing moves before the click, or it would open what is there then.
      if (to === 100) expect(grip).toHaveAttribute("aria-valuenow", was);
      fireEvent.click(grip, { clientY: to });
    };
    expect(grip).toHaveAttribute("aria-valuenow", "31");
    tap();
    expect(grip).toHaveAttribute("aria-valuenow", "16");
    tap(102);
    expect(grip).toHaveAttribute("aria-valuenow", "46");
    tap(200);
    expect(grip).toHaveAttribute("aria-valuenow", "66");
    tap(400);
    expect(grip).toHaveAttribute("aria-valuenow", "80");
    fireEvent.keyDown(grip, { key: "Enter" });
    expect(grip).toHaveAttribute("aria-valuenow", "16");
  });

  it("leaves more room for the work on a short phone", () => {
    const real = window.matchMedia;
    const spy = vi.spyOn(window, "matchMedia").mockImplementation((asked) => ({
      ...real(asked),
      matches: asked === "(max-height: 40rem)",
    }));
    onTestFinished(() => spy.mockRestore());
    show("?at=stock");
    const grip = screen.getByRole("separator");
    expect(grip).toHaveAttribute("aria-valuenow", "26");
  });
});

describe("the focus of a keyboard", () => {
  it("moves on to what took the place of the pressed button", () => {
    show("?at=limits");
    fireEvent.click(button(/Stretch film/));
    expect(button("Change")).toHaveFocus();
    fireEvent.click(button("Change"));
    expect(screen.getByRole("searchbox", { name: "Product" })).toHaveFocus();
  });

  it("stays in the message after Undo, which then goes away by itself", async () => {
    command(historyRefs.undo);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      show();
      act(() => now.desk().tell({ text: "Moved.", historyId: "h1" }));
      act(() => button("Undo").focus());
      act(() => void vi.advanceTimersByTime(20_000));
      expect(now.message()).toBe("Moved.");
      fireEvent.click(button("Undo"));
      await waitFor(() => expect(now.message()).toBe("Undone: Moved."));
      expect(document.body).not.toHaveFocus();
      act(() => void vi.advanceTimersByTime(8_100));
      expect(now.message()).toBe("");
      expect(screen.getByRole("heading", { name: "Page todo" })).toHaveFocus();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("sizes and rules that are not saved yet", () => {
  it("shows them on the map, and the real ones again afterwards", () => {
    show("?at=settings");
    const { layout, places, fullPercent } = map.scene;
    expect(places.get("FG1-A1")).toMatchObject({ stored: 1, capacity: 4 });

    fireEvent.click(button("Try"));
    expect(map.scene.key).toBe("b1");
    expect(map.scene.fullPercent).toBe(40);
    expect(map.scene.layout).toMatchObject({ w: 9_000 });
    expect(map.scene.layout.places).toMatchObject([
      { code: "FG1-A1", w: 5_200 },
    ]);

    fireEvent.click(button("Try"));
    expect(map.scene).toMatchObject({ fullPercent });
    expect(map.scene.layout.places).toEqual(layout.places);
  });
});
