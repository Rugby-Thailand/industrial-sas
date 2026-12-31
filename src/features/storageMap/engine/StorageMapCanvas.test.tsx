import { act, fireEvent, render, screen } from "@testing-library/react";
import { axe } from "jest-axe";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compileLayout } from "../../../../convex/model/storageMap/language";
import { fg1 } from "../../../../convex/model/storageMap/layouts/fg1";
import { mainHall } from "../../../../convex/model/storageMap/layouts/mainHall";
import {
  StorageMapCanvas,
  type StorageMapCanvasProps,
} from "./StorageMapCanvas";
import { lookWith, palletAtSeat, sceneOf } from "./testScene";
import type { MapLabels, StorageMapHandle } from "./types";

const layout = compileLayout(fg1);
const LABELS: MapLabels = {
  area: ({ kind }) => `area ${kind}`,
  metres: (value, digits) => `${value.toFixed(digits)} metres`,
  closed: (name) => `${name} shut`,
  room: (count) => `${count} free`,
  card: (codes) => [{ text: codes.join() }],
  drag: () => ({ text: "drag", refused: false }),
};

/** Answers every call, so jsdom can stand in for a graphics card. */
function fakeContext(answers: Record<string, unknown> = {}) {
  const calls: Record<string, ReturnType<typeof vi.fn>> = {};
  const context = new Proxy({} as Record<string, unknown>, {
    get: (target, name: string) =>
      name in answers
        ? answers[name]
        : name in target
          ? target[name]
          : /^[A-Z0-9_]+$/.test(name)
            ? 1
            : (calls[name] ??= vi.fn(() => ({}))),
    set(target, name: string, value) {
      target[name] = value;
      return true;
    },
  });
  return { context, calls };
}
const pixels = (_x: number, _y: number, width: number, height: number) => ({
  data: new Uint8ClampedArray(width * height * 4).fill(90),
});

let gl: ReturnType<typeof fakeContext>;
let words: string[];
let hasWebgl: boolean;
/** The size of the page changed. */
let resize: (width: number, height: number) => void;

beforeEach(() => {
  gl = fakeContext({ isContextLost: () => false });
  words = [];
  hasWebgl = true;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((
    kind: string,
  ) => {
    if (kind === "webgl2") return hasWebgl ? gl.context : null;
    return fakeContext({
      measureText: (text: string) => ({ width: text.length * 7 }),
      fillText: (text: string) => words.push(text),
      getImageData: pixels,
    }).context;
  }) as never);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly changed: ResizeObserverCallback) {}
      observe() {
        resize = (width, height) =>
          this.changed(
            [{ contentRect: { width, height } }] as never,
            this as never,
          );
        resize(800, 600);
      }
      disconnect() {}
      unobserve() {}
    },
  );
  vi.stubGlobal(
    "matchMedia",
    // Nothing flies, so every picture is the last one.
    () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
  );
  vi.stubGlobal("Path2D", class {});
  HTMLElement.prototype.setPointerCapture ??= () => {};
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const nextFrame = () =>
  act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));

function setUp(more: Partial<StorageMapCanvasProps> = {}) {
  let handle: StorageMapHandle | null = null;
  const onPick = vi.fn();
  const props: StorageMapCanvasProps = {
    scene: sceneOf(layout),
    view: "2d",
    floor: "1",
    mode: "stock",
    show: { names: true, sizes: true, areas: true },
    labels: LABELS,
    name: "Map of FG1",
    facts: [],
    onPick,
    onHandle: (next) => {
      handle = next;
    },
    ...more,
  };
  const view = render(<StorageMapCanvas {...props} />, { wrapper: StrictMode });
  return {
    onPick,
    map: () => screen.getByRole("application", { name: "Map of FG1" }),
    handle: () => handle,
    unmount: view.unmount,
    update: (next: Partial<StorageMapCanvasProps>) =>
      view.rerender(<StorageMapCanvas {...props} {...next} />),
  };
}

/** The map moves step by step, with a clock that its frames share. */
function letItMove() {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  // The frames of jsdom have a clock of their own.
  const frame = window.requestAnimationFrame.bind(window);
  vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback) =>
    frame(() => draw(performance.now())),
  );
}

describe("StorageMapCanvas", () => {
  it("has a name, and the selection in words", async () => {
    const { map } = setUp({ facts: ["R05: empty", "Room for 28"] });
    expect(map()).toHaveAccessibleDescription("R05: empty Room for 28");
    vi.useRealTimers();
    expect(await axe(document.body)).toHaveNoViolations();
  });

  it("goes from spot to spot with the arrow keys", () => {
    const { map, onPick, update } = setUp({ selected: ["FG1-R05"] });
    fireEvent.keyDown(map(), { key: "ArrowRight" });
    expect(onPick).toHaveBeenLastCalledWith("FG1-R06", {
      additive: false,
      codes: ["FG1-R06"],
    });
    update({ selected: ["FG1-R06"] });
    fireEvent.keyDown(map(), { key: "ArrowLeft" });
    expect(onPick.mock.lastCall![0]).toBe("FG1-R05");
    // Other keys stay with the page.
    expect(fireEvent.keyDown(map(), { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(map(), { key: "ArrowLeft", metaKey: true })).toBe(
      true,
    );
  });

  it("starts at the first spot when nothing is selected", () => {
    const { map, onPick } = setUp();
    fireEvent.keyDown(map(), { key: "ArrowDown" });
    expect(onPick.mock.lastCall![0]).toBe(layout.places[0]!.code);
  });

  it("zooms with plus and minus and flies with Enter", () => {
    const { map, handle } = setUp({ selected: ["FG1-R05"] });
    const apart = () => {
      const a = handle()!.inspect().at("FG1-R05")!;
      const b = handle()!.inspect().at("FG1-R08")!;
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    };
    const start = apart();
    fireEvent.keyDown(map(), { key: "+" });
    expect(apart()).toBeCloseTo(start / 0.8, 0);
    fireEvent.keyDown(map(), { key: "-" });
    expect(apart()).toBeCloseTo(start, 0);
    fireEvent.keyDown(map(), { key: "Enter" });
    expect(handle()!.inspect().at("FG1-R05")![0]).toBeCloseTo(400, 0);
  });

  it("keeps a place in the middle when the map gets smaller", () => {
    const { handle } = setUp({ view: "3d", floor: null });
    // Too small there to read.
    resize(200, 400);
    handle()!.flyTo(["FG1-R10"]);
    for (const [width, height] of [
      [200, 400],
      [300, 240],
    ] as const) {
      resize(width, height);
      const [x, y] = handle()!.inspect().at("FG1-R10")!;
      expect(x).toBeCloseTo(width / 2, 0);
      expect(y).toBeGreaterThan(height / 4);
      expect(y).toBeLessThan((height * 3) / 4);
    }
  });

  it("stays with the spot shown last when the keyboard makes it smaller", () => {
    const { handle } = setUp();
    const at = (code: string) => handle()!.inspect().at(code)!;
    resize(200, 150);
    handle()!.flyTo(["FG1-R10"]);
    resize(800, 600);
    // Its neighbour is easy to see, so the map does not move.
    const before = at("FG1-R09");
    handle()!.flyTo(["FG1-R09"]);
    expect(at("FG1-R09")).toEqual(before);
    resize(800, 300);
    const away = (code: string) =>
      Math.hypot(at(code)[0] - 400, at(code)[1] - 150);
    expect(away("FG1-R09")).toBeLessThan(away("FG1-R10"));
  });

  it("ends at the spot chosen last while it still flies to another", async () => {
    letItMove();
    const { handle } = setUp();
    resize(200, 150);
    await nextFrame();
    const at = () => handle()!.inspect().at("FG1-R05")!;
    act(() => handle()!.flyTo(["FG1-R10"]));
    for (let i = 0; i < 6; i++) await nextFrame();
    // Now it is easy to see, but at the end it would not be.
    act(() => handle()!.flyTo(["FG1-R05"]));
    for (let was = ""; was !== String(at()); await nextFrame())
      was = String(at());
    expect(at()[0]).toBeCloseTo(100, 0);
  });

  it("goes on with the floor of the spots a page shows when 3D becomes 2D", async () => {
    const hall = compileLayout(mainHall);
    const up = hall.places.filter((place) => place.floor === 2);
    const props = { scene: sceneOf(hall), floor: null };
    const { handle, update } = setUp({ ...props, view: "3d" });
    act(() => handle()!.flyTo(up.slice(0, 3).map(({ code }) => code)));
    update({ ...props, view: "2d" });
    expect(handle()!.inspect().view).toEqual({ view: "2d", floor: "2" });
    expect(() => resize(500, 700)).not.toThrow();
  });

  it("goes back to where it was before a page turned it", () => {
    const { handle, map } = setUp();
    const at = () => handle()!.inspect().at("FG1-R10")!;
    resize(200, 150);
    const whole = at();
    handle()!.rest();
    expect(at()).toEqual(whole);
    handle()!.flyTo(["FG1-R10"]);
    expect(at()).not.toEqual(whole);
    handle()!.rest();
    expect(at()).toEqual(whole);

    // What somebody did by hand stays.
    fireEvent.keyDown(map(), { key: "+" });
    const nearer = at();
    handle()!.flyTo(["FG1-L05"]);
    handle()!.flyTo(["FG1-R10"]);
    handle()!.rest();
    expect(at()[0]).toBeCloseTo(nearer[0], 3);
    handle()!.flyTo(["FG1-L05"]);
    fireEvent.keyDown(map(), { key: "-" });
    const later = at();
    handle()!.rest();
    expect(at()).toEqual(later);
  });

  it("takes the floor above away while it hides a place", () => {
    const onView = vi.fn();
    const { handle } = setUp({
      scene: sceneOf(compileLayout(mainHall)),
      view: "3d",
      floor: null,
      onView,
    });
    const floor = () => handle()!.inspect().view.floor;
    handle()!.flyTo(["F1-L5-11"]);
    expect(floor()).toBe("1");
    expect(onView).toHaveBeenLastCalledWith({ view: "3d", floor: "1" });
    // On the upper floor nothing is in the way.
    handle()!.flyTo(["F2-L5-1"]);
    expect(floor()).toBeNull();
    handle()!.flyTo(["F1-L5-11"]);
    handle()!.rest();
    expect(floor()).toBeNull();
    // Away from the upper floor every floor stays.
    handle()!.flyTo(["F1-L1-1"]);
    expect(floor()).toBeNull();

    // A floor that somebody chose comes back too, and one chosen since stays.
    handle()!.setFloor("2");
    handle()!.flyTo(["F1-L1-1"]);
    expect(floor()).toBe("1");
    handle()!.rest();
    expect(floor()).toBe("2");
    handle()!.flyTo(["F1-L1-1"]);
    handle()!.setFloor(null);
    handle()!.rest();
    expect(floor()).toBeNull();
  });

  it.each(["a tap", "the wheel", "the plus button"])(
    "is a plan in 2D, also when %s comes while it still turns",
    async (what) => {
      letItMove();
      const { map, handle, update } = setUp({ view: "3d" });
      await nextFrame();
      /** How far two spots of one row are out of line. */
      const skew = () => {
        const a = handle()!.inspect().at("FG1-R05")!;
        const b = handle()!.inspect().at("FG1-R08")!;
        return Math.min(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
      };
      expect(skew()).toBeGreaterThan(5);
      update({ view: "2d" });
      for (let i = 0; i < 4; i++) await nextFrame();
      expect(skew()).toBeGreaterThan(1);
      const at = { clientX: 5, clientY: 5, pointerId: 1, pointerType: "touch" };
      if (what === "a tap") {
        fireEvent.pointerDown(map(), at);
        fireEvent.pointerUp(map(), at);
      } else if (what === "the wheel")
        fireEvent.wheel(map(), { ...at, deltaY: -40 });
      else handle()!.zoomBy(1.5);
      for (let i = 0; i < 90 && skew() > 0.01; i++) await nextFrame();
      expect(skew()).toBeLessThan(0.01);
    },
  );

  it.each(["2d", "3d"] as const)(
    "turns twice when it is asked twice at once in %s",
    async (view) => {
      letItMove();
      const { handle } = setUp({ view });
      await nextFrame();
      const at = () => handle()!.inspect().at("FG1-R05")!;
      const turn = async (...degrees: number[]) => {
        for (const one of degrees) {
          handle()!.rotateBy(one);
          await nextFrame();
        }
        // Until it stands still.
        for (let was = ""; was !== String(at()); await nextFrame())
          was = String(at());
      };
      const before = at();
      await turn(90, 90);
      expect(
        Math.hypot(at()[0] - before[0], at()[1] - before[1]),
      ).toBeGreaterThan(5);
      await turn(90, 90);
      expect(at()[0]).toBeCloseTo(before[0], 0);
      expect(at()[1]).toBeCloseTo(before[1], 0);
    },
  );

  it("picks the spot that was clicked, or none", () => {
    const { map, handle, onPick } = setUp();
    const click = (clientX: number, clientY: number, more = {}) => {
      const at = { clientX, clientY, pointerId: 1, pointerType: "mouse" };
      fireEvent.pointerDown(map(), { ...at, ...more });
      fireEvent.pointerUp(map(), { ...at, ...more });
    };
    const [x, y] = handle()!.inspect().at("FG1-R05")!;
    click(x, y, { metaKey: true });
    expect(onPick).toHaveBeenLastCalledWith("FG1-R05", {
      additive: true,
      codes: ["FG1-R05"],
    });
    click(1, 1);
    expect(onPick).toHaveBeenLastCalledWith(null, {
      additive: false,
      codes: [],
    });
  });

  it.each([
    ["touch", 8, "a tap"],
    ["mouse", 4, "a tap"],
    // The map follows the whole way, also the part that could be a slip.
    ["mouse", 8, "moves the map"],
    ["touch", 14, "moves the map"],
  ])("a %s that goes %i pixels is %s", (pointerType, far, result) => {
    const { map, handle, onPick } = setUp();
    const [x, y] = handle()!.inspect().at("FG1-R05")!;
    const at = { pointerId: 1, pointerType, clientX: x };
    fireEvent.pointerDown(map(), { ...at, clientY: y });
    // In small steps, as a real finger does it.
    for (let step = 1; step <= far; step += 1)
      fireEvent.pointerMove(map(), { ...at, clientY: y - step });
    fireEvent.pointerUp(map(), { ...at, clientY: y - far });
    const tap = result === "a tap";
    expect(onPick).toHaveBeenCalledTimes(tap ? 1 : 0);
    const now = handle()!.inspect().at("FG1-R05")![1];
    expect(y - now).toBeCloseTo(tap ? 0 : far, 0);
  });

  it("adds spots with the arrow keys while selecting", () => {
    const { map, onPick, update } = setUp({
      tool: "select",
      selected: ["FG1-R05"],
    });
    fireEvent.keyDown(map(), { key: "ArrowRight" });
    expect(onPick.mock.lastCall![0]).toBe("FG1-R06");
    // From the spot that came last, and never one that is in already.
    update({ tool: "select", selected: ["FG1-R05", "FG1-R06"] });
    fireEvent.keyDown(map(), { key: "ArrowRight" });
    expect(onPick.mock.lastCall![0]).toBe("FG1-R07");
  });

  it("gets all its words from the labels", async () => {
    const closed = lookWith([], { name: "FG1-R05", closed: true });
    setUp({ scene: sceneOf(layout, [["FG1-R05", closed]]) });
    await nextFrame();
    expect(words).toContain("R05 shut");
    expect(words).toContain("area closed");
    expect(words.some((word) => /^\d+\.\d\d metres$/.test(word))).toBe(true);
  });

  it("sends only the spots that changed to the graphics card", async () => {
    const { update } = setUp();
    await nextFrame();
    const { bufferData, bufferSubData } = gl.calls;
    bufferData!.mockClear();
    bufferSubData?.mockClear();
    const look = lookWith([palletAtSeat("new")]);
    update({ scene: sceneOf(layout, [["FG1-R05", look]]) });
    await nextFrame();
    expect(gl.calls.bufferSubData).toHaveBeenCalled();
    // The boxes stay; only the short list of what is dimmed is new.
    for (const [, data] of bufferData!.mock.calls)
      expect(data).toBeInstanceOf(Uint8Array);
  });

  it("lifts a pallet that was looked for without drawing the stock again", async () => {
    letItMove();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const look = lookWith([palletAtSeat("one", 0, 0, { code: "P-000412" })]);
    const props = {
      scene: sceneOf(layout, [["FG1-R05", look]]),
      selected: ["FG1-R05"],
      view: "3d" as const,
    };
    const { update } = setUp(props);
    await nextFrame();
    const stock = gl.calls.drawArraysInstanced!;
    const later = async (ms: number) => {
      const before = [stock.mock.calls.length, words.length] as const;
      act(() => void vi.advanceTimersByTime(ms));
      await nextFrame();
      return {
        stock: stock.mock.calls.length > before[0],
        marks: words.length > before[1],
      };
    };
    update({ ...props, highlight: "one" });
    expect(await later(0)).toEqual({ stock: true, marks: true });
    // The camera is on its way: nothing is new.
    expect(await later(200)).toEqual({ stock: false, marks: false });
    for (let ms = 300; ms <= 600; ms += 100)
      expect(await later(100)).toEqual({ stock: false, marks: true });
    expect(await later(1_000)).toEqual({ stock: false, marks: false });
  });

  it("comes back when the graphics card does", () => {
    const onLost = vi.fn();
    const onReady = vi.fn();
    const { map, handle } = setUp({ onLost, onReady });
    const canvas = map();
    onReady.mockClear();
    const lost = new Event("webglcontextlost", { cancelable: true });
    act(() => void canvas.dispatchEvent(lost));
    expect(lost.defaultPrevented).toBe(true);
    expect(onLost).toHaveBeenCalledOnce();
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextrestored"));
      handle()!.resize(800, 600);
    });
    expect(onReady).toHaveBeenCalledOnce();
    act(() => void vi.advanceTimersByTime(5_000));
    expect(map()).toBe(canvas);
  });

  it("paints without the graphics card when that stays away", () => {
    const { map, handle, onPick } = setUp({ selected: ["FG1-R05"] });
    const canvas = map();
    expect(handle()!.inspect().software).toBe(false);
    act(() => void canvas.dispatchEvent(new Event("webglcontextlost")));
    act(() => void vi.advanceTimersByTime(3_100));
    expect(map()).not.toBe(canvas);
    expect(handle()!.inspect().software).toBe(true);
    // It still knows what was selected.
    fireEvent.keyDown(map(), { key: "ArrowRight" });
    expect(onPick.mock.lastCall![0]).toBe("FG1-R06");
  });

  it("paints without the graphics card when that cannot draw the map", () => {
    const letGo = vi.fn();
    gl = fakeContext({
      isContextLost: () => false,
      getShaderParameter: () => false,
      getProgramParameter: () => false,
      getShaderInfoLog: () => "no",
      getProgramInfoLog: () => "no",
      getExtension: () => ({ loseContext: letGo }),
    });
    const { map, handle, onPick } = setUp({ selected: ["FG1-R05"] });
    act(() => void vi.runOnlyPendingTimers());
    expect(handle()!.inspect().software).toBe(true);
    expect(letGo).toHaveBeenCalled();
    fireEvent.keyDown(map(), { key: "ArrowRight" });
    expect(onPick.mock.lastCall![0]).toBe("FG1-R06");
  });

  it("works without WebGL, and lets go of everything at the end", () => {
    hasWebgl = false;
    const { handle, unmount } = setUp({ view: "3d", floor: null });
    expect(handle()!.inspect().software).toBe(true);
    unmount();
    expect(handle()).toBeNull();
  });
});
