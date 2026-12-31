/**
 * The map: takes what the outside tells it, turns the pointer and the keys
 * into events, and draws once for each frame in which something changed.
 */
import {
  bestFit,
  between,
  fitted,
  groundAt,
  heldAt,
  lensOf,
  limited,
  PITCH,
  project,
  QUARTER,
  zoomedAt,
  type Camera,
  type Lens,
  type Stage,
} from "./camera";
import { clamp } from "./geometry";
import { Ink } from "./ink";
import { listen, type InputActions } from "./input";
import { createLift } from "./lift";
import {
  drawArrows,
  drawHighlight,
  drawPin,
  drawRoute,
  drawSelectBox,
  drawTape,
  glassBoxes,
  tapeLength,
  type ScreenBox,
} from "./marks";
import { MapModel, type BoxRange } from "./model";
import { aisleSigns, areaNames, placeNames, rowNames } from "./names";
import type { Painter } from "./painter";
import { readPalette, watchTheme } from "./palette";
import { floorPoint, palletAt, placeAt, type FloorPoint } from "./picking";
import type { PlaceNode } from "./placeBoxes";
import { createQuality } from "./quality";
import { scaleBar, wallLengths } from "./rulers";
import { createSoftwarePainter } from "./softwarePainter";
import type {
  MapArrow,
  MapFilter,
  MapGhosts,
  MapPoint,
  MapRoute,
  MapShow,
  MapTool,
  MapView,
  StorageMapHandle,
  StorageMapOptions,
} from "./types";
import { createWebglPainter } from "./webglPainter";

const SHOW_ALL: MapShow = { names: true, sizes: true, areas: true };
const NOTHING: ReadonlySet<string> = new Set();
/** Below this tilt the picture is a plan. */
const PLAN_TILT = 0.06;
const TIME = { view: 620, fly: 480, floor: 420, turn: 360, step: 220 } as const;
/** Pointer keys and the way they go on the screen. */
const ARROWS: Readonly<Record<string, MapPoint>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** The key of a floor in `setFloor` and `onView`. */
export const floorKey = (floor: { readonly n: number }) => String(floor.n);

interface PalletDrag {
  readonly palletId: string;
  readonly from: string;
  to: string | null;
  point: MapPoint;
}

export function createStorageMap(
  canvas: HTMLCanvasElement,
  options: StorageMapOptions,
): StorageMapHandle {
  const { ink: inkCanvas, events = {}, canDrag } = options;
  let labels = options.labels;
  const makePainter = (): Painter => {
    const painter =
      (options.software ? null : createWebglPainter(canvas)) ??
      createSoftwarePainter(canvas);
    if (!painter) throw new Error("This browser cannot draw the map");
    return painter;
  };
  let painter = makePainter();
  const ink = new Ink(
    inkCanvas.getContext("2d")!,
    getComputedStyle(canvas).fontFamily,
  );
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let palette = readPalette(canvas.parentElement ?? document.body);

  let model: MapModel | null = null;
  let view: MapView = options.view ?? "3d";
  let floor: number | null = numberOf(options.floor ?? null);
  let mode = options.mode ?? "stock";
  let show = options.show ?? SHOW_ALL;
  let filter: MapFilter | null = null;
  let tool: MapTool | null = null;
  let selected: readonly string[] = [];
  let picked = NOTHING;
  let highlight: string | null = null;
  let route: MapRoute | null = null;
  let arrows: readonly MapArrow[] = [];
  let ghosts: MapGhosts | null = null;

  let hovered = -1;
  let pointer: MapPoint | null = null;
  /** A pallet under the button that is down, not moved yet. */
  let held: Pick<PalletDrag, "palletId" | "from"> | null = null;
  let drag: PalletDrag | null = null;
  let selectBox: ScreenBox | null = null;
  let tape: FloorPoint[] = [];
  let cursor: FloorPoint | null = null;

  let stage: Stage = { width: 0, height: 0 };
  let camera: Camera = {
    x: 0,
    y: 0,
    z: 0,
    span: 30,
    yaw: 0,
    pitch: PITCH.start,
    tilt: view === "3d" ? 1 : 0,
  };
  /** The camera does not show the whole building, so it stays where it is. */
  let moved = false;
  /** Where a page turned the map to. Null once somebody moved it by hand. */
  let aim: readonly string[] | null = null;
  /** Where somebody had the map before a page turned it. */
  let own: Camera | null = null;
  /** The floor somebody chose, while a page shows another one. */
  let chosenFloor: { readonly n: number | null } | null = null;
  /** Asked for before the map had a size. */
  let early: readonly string[] = [];
  let flight: ((now: number) => boolean) | null = null;
  /** Where the flight turns to. */
  let heading = 0;

  let queued = 0;
  /** The next frame draws the stock too, not only the marks over it. */
  let whole = true;
  let lastFrame = 0;
  let frameMs = 0;
  let paintedCamera: Camera | null = null;
  let lost = false;
  let ready = false;
  let disposed = false;
  /** What has to be sent to the painter before the next picture. */
  let stale: "nothing" | "dims" | "all" = "all";

  function numberOf(key: string | null) {
    return key === null ? null : Number(key);
  }

  /* ---------- Camera ---------- */

  const lensFor = (at: Camera): Lens => {
    const { w, d } = model!.layout;
    return lensOf(at, stage, {
      x: w / 2000,
      y: d / 2000,
      radius: Math.hypot(w, d) / 1000,
    });
  };
  const lensNow = () => lensFor(camera);
  const best = (of: MapView) =>
    bestFit(
      lensFor,
      model!.bounds(),
      model!.corners(),
      of,
      model!.layout.floors.length,
    );

  function setCamera(next: Camera) {
    camera = next;
    draw();
  }
  /** Straight from above in 2D, from aside in 3D: nothing in between. */
  const upright = (): Partial<Camera> =>
    view === "3d" ? { tilt: 1 } : { tilt: 0, yaw: straightYaw() };
  /** Where the map turns to, or stands. */
  const turned = () => (flight ? heading : camera.yaw);
  const straightYaw = () => Math.round(turned() / QUARTER) * QUARTER;
  /** Somebody takes over while the map still moves by itself. */
  function land() {
    if (!flight) return;
    flight = null;
    setCamera({ ...camera, ...upright() });
  }
  function fly(change: Partial<Camera>, duration: number) {
    const to = { ...upright(), ...change };
    heading = to.yaw ?? turned();
    // Nothing was on the screen yet, so there is nothing to move from.
    if (calm.matches || !paintedCamera) {
      flight = null;
      setCamera({ ...camera, ...to });
      return;
    }
    const from = camera;
    const start = performance.now();
    flight = (now) => {
      const share = clamp((now - start) / duration, 0, 1);
      camera = between(from, to, share);
      return share < 1;
    };
    draw();
  }
  function byHand() {
    moved = true;
    aim = null;
  }
  function aimAt(codes: readonly string[]) {
    if (!aim) own = moved ? camera : null;
    moved = true;
    aim = codes;
    fly(viewOfAim(), TIME.fly);
  }
  function refit(duration: number = TIME.fly) {
    moved = false;
    aim = null;
    if (model && stage.width) fly(best(view), duration);
  }
  function zoom(factor: number, [x, y]: MapPoint) {
    land();
    byHand();
    setCamera(zoomedAt(camera, lensFor, model!.bounds(), factor, x, y));
  }

  /** The place as large as it is comfortable to look at. */
  function viewOf({ box, middle, place }: PlaceNode): Partial<Camera> {
    const [x0, y0, z, x1, y1] = box;
    return {
      x: middle[0],
      y: middle[1],
      z,
      // Never further away than the whole floor.
      span: Math.min(
        best(view).span,
        clamp(
          Math.max(x1 - x0, y1 - y0) * (view === "3d" ? 3.4 : 4),
          place.rack ? 15 : 12,
          40,
        ),
      ),
    };
  }
  function viewOfAll(nodes: readonly PlaceNode[]): Partial<Camera> {
    const xs = nodes.flatMap(({ box }) => [box[0], box[3]]);
    const ys = nodes.flatMap(({ box }) => [box[1], box[4]]);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
    return {
      x: (x0 + x1) / 2,
      y: (y0 + y1) / 2,
      z: nodes[0]!.box[2],
      span: Math.max(
        15,
        1.6 * Math.max(y1 - y0, ((x1 - x0) * stage.height) / stage.width),
      ),
    };
  }
  const nodesOf = (codes: readonly string[]) =>
    codes.flatMap((code) => model!.nodeOf(code) ?? []);
  /** Nothing to change when none of them is on the floor that is shown. */
  function viewOfAim(): Partial<Camera> {
    const nodes = nodesOf(aim ?? []).filter((node) => node.visible);
    if (!nodes.length) return {};
    return nodes.length === 1 ? viewOf(nodes[0]!) : viewOfAll(nodes);
  }
  function goTo(node: PlaceNode) {
    byHand();
    fly(viewOf(node), TIME.fly);
  }
  const easyToSee = (node: PlaceNode) => {
    const lens = lensNow();
    const [x0, y0, z, x1, y1] = node.box;
    const [x, y] = project(lens, node.middle[0], node.middle[1], z);
    return (
      Math.max(x1 - x0, y1 - y0) * lens.pixels > 26 &&
      x > 20 &&
      y > 20 &&
      x < stage.width - 60 &&
      y < stage.height - 20
    );
  };

  /* ---------- What is drawn ---------- */

  const planNow = () => camera.tilt < PLAN_TILT;
  function rebuild() {
    if (!model) return;
    model.setView({ floor, plan: planNow(), mode, palette });
    stale = "all";
    draw();
  }
  function marksChanged() {
    if (stale === "nothing") stale = "dims";
    draw();
  }
  /** Sends what changed to the painter. */
  function sendModel(to: MapModel) {
    if (stale === "nothing") return;
    to.mark(filter, selected, picked);
    if (stale === "all") painter.load(to);
    painter.dim(to);
    stale = "nothing";
  }

  /** In 2D a rack bay stands for its levels: the lowest one is drawn. */
  const drawnNode = (node: PlaceNode | undefined) =>
    node && model!.view.plan
      ? model!.nodes[node.bay.find((i) => model!.nodes[i]!.place.level < 2)!]
      : node;

  function floorChanged(next: number | null) {
    floor = next;
    hovered = -1;
    pointer = null;
    tape = [];
    cursor = null;
    rebuild();
  }
  const tellView = () =>
    events.onView?.({ view, floor: floor === null ? null : String(floor) });

  function draw() {
    whole = true;
    drawMarks();
  }
  function drawMarks() {
    if (!queued && !disposed) queued = requestAnimationFrame(frame);
  }

  function setPixels(target: HTMLCanvasElement, share: number) {
    const scale = Math.min(devicePixelRatio || 1, 2) * share;
    const width = Math.round(stage.width * scale);
    const height = Math.round(stage.height * scale);
    // Setting a size clears the canvas, even when it is the same.
    if (target.width !== width) target.width = width;
    if (target.height !== height) target.height = height;
    return scale;
  }

  const lift = createLift(calm, drawMarks);
  const quality = createQuality({
    busy: () => queued > 0 || flight !== null || input.active,
    sharpen: draw,
  });

  function frame(now: number) {
    queued = 0;
    if (!model || !stage.width || lost) return;
    if (!whole) return paint(model, false);
    whole = false;
    const started = performance.now();
    if (flight && !flight(now)) flight = null;
    if (model.view.plan !== planNow()) rebuild();
    quality.frame(
      paintedCamera !== null && paintedCamera !== camera,
      now - lastFrame,
      now,
    );
    lastFrame = now;
    paintedCamera = camera;
    setPixels(canvas, quality.level);
    sendModel(model);
    paint(model, true);
    const spent = performance.now() - started;
    frameMs = frameMs ? frameMs * 0.8 + spent * 0.2 : spent;
    if (!ready) {
      ready = true;
      events.onReady?.();
    }
    if (flight) draw();
  }

  function paint(from: MapModel, stock: boolean) {
    const lens = lensNow();
    const main = selected.length === 1 ? from.nodeOf(selected[0]) : undefined;
    const drawn = drawnNode(main);
    const pinned = drawn?.index ?? -1;
    const glass = glassBoxes(from, lens, drawn, ghosts);
    const underPointer = drag || hovered === pinned ? -1 : hovered;
    if (stock)
      painter.paint({
        model: from,
        lens,
        selected: pinned,
        hovered: underPointer,
        glass,
        rough: quality.rough,
      });

    ink.begin(palette);
    const names = { ink, model: from, lens, labels, show, filter, pinned };
    if (show.sizes) wallLengths(ink, from, lens, labels);
    const needed = placeNames(names);
    areaNames(names);
    const signed = aisleSigns(names);
    drawArrows(ink, from, lens, arrows);
    if (route) drawRoute(ink, from, lens, route);
    rowNames(names, needed, signed);
    if (selectBox) drawSelectBox(ink, selectBox);
    if (tool === "measure") drawTape(ink, lens, labels, tapePoints());
    const sticker = highlight
      ? drawHighlight(ink, from, lens, drawn, highlight, lift.progress())
      : undefined;
    if (sticker) lift.goOn();
    const over = from.nodes[underPointer];
    // A card needs a pointer that rests on the place, and nothing else to say.
    if (over && pointer && !tool && !filter?.room)
      ink.tag(
        labels.card(from.codesOf(over)).map((line, i) => ({
          text: line.text,
          size: i ? 13 : 14,
          bold: line.strong ?? i === 0,
          ...(line.quiet ? { colour: palette.css.cardQuiet } : {}),
        })),
        pointer,
        palette.css.ink,
      );
    else if (over) drawPin(ink, from, lens, over, palette.css.ink, []);
    if (drawn) {
      const pins = ghosts ? glass : [];
      drawPin(ink, from, lens, drawn, palette.css.pick, pins, sticker);
    }
    if (drag) {
      const { text, refused } = labels.drag(drag.palletId, drag.to);
      ink.tag(
        [{ text, size: 13, bold: true }],
        drag.point,
        refused ? palette.css.ink : palette.css.pick,
      );
    }
    scaleBar(ink, lens, labels);
  }

  /* ---------- Pointer and keys ---------- */

  const tapePoints = () =>
    tape.length === 1 && cursor ? [tape[0]!, cursor] : tape;
  function tellMeasure() {
    const points = tapePoints();
    events.onMeasure?.({
      points: points.map((point) => point.onFloor),
      metres: tapeLength(points),
      cursor: cursor?.onFloor ?? null,
    });
  }
  const nodeAt = ([x, y]: MapPoint) =>
    model!.nodes[placeAt(model!, lensNow(), x, y)];
  const palletUnder = (node: PlaceNode, [x, y]: MapPoint) =>
    model!.view.plan && node.place.rack
      ? null
      : palletAt(node, lensNow(), x, y);

  /** Only in the open place, so a drag elsewhere still moves the map. */
  function draggable(point: MapPoint) {
    if (!canDrag || tool || selected.length !== 1) return null;
    const node = nodeAt(point);
    if (!node || node.place.code !== selected[0]) return null;
    const pallet = palletUnder(node, point);
    return pallet?.state === "stored" && canDrag(pallet.id, node.place.code)
      ? { palletId: pallet.id, from: node.place.code }
      : null;
  }
  function cursorStyle(name: string) {
    canvas.style.cursor = tool ? "crosshair" : name;
  }

  function pickNode(
    node: PlaceNode | undefined,
    additive: boolean,
    at?: MapPoint,
  ) {
    const palletId = node && at ? palletUnder(node, at)?.id : undefined;
    events.onPick?.(node?.place.code ?? null, {
      additive: additive || tool === "select",
      codes: node ? model!.codesOf(node) : [],
      ...(palletId === undefined ? {} : { palletId }),
    });
  }

  /**
   * The nearest place that way: straight ahead counts more than aside. While
   * several are selected, the last one is where it goes on, and what is
   * selected already is skipped.
   */
  function step([dx, dy]: MapPoint) {
    const { nodes } = model!;
    const lens = lensNow();
    const known = new Set(
      tool === "select"
        ? selected.map((code) => drawnNode(model!.nodeOf(code)))
        : [],
    );
    const usable = (node: PlaceNode) =>
      node.visible &&
      !known.has(node) &&
      (view === "3d" || node.place.level < 2) &&
      (!filter?.room ||
        model!
          .codesOf(node)
          .some((code) => (filter!.room!.get(code) ?? 0) > 0));
    const middle = ({ middle: [x, y], box }: PlaceNode) =>
      project(lens, x, y, box[2]);
    const from = drawnNode(model!.nodeOf(selected.at(-1)));
    if (!from?.visible) return pickNode(nodes.find(usable), false);
    const [x, y] = middle(from);
    let found: PlaceNode | undefined;
    let shortest = Infinity;
    for (const node of nodes) {
      if (node === from || !usable(node)) continue;
      const at = middle(node);
      const along = (at[0] - x) * dx + (at[1] - y) * dy;
      const aside = Math.abs((at[0] - x) * dy) + Math.abs((at[1] - y) * dx);
      if (along > 2 && along + aside * 4 < shortest) {
        shortest = along + aside * 4;
        found = node;
      }
    }
    if (!found) return;
    pickNode(found, false);
    const at = middle(found);
    if (
      at[0] < 30 ||
      at[1] < 30 ||
      at[0] > stage.width - 30 ||
      at[1] > stage.height - 30
    ) {
      byHand();
      fly({ x: found.middle[0], y: found.middle[1] }, 260);
    }
  }

  const actions: InputActions = {
    hold: land,
    grab(point, mouse) {
      if (!model) return null;
      if (tool === "select") return "box";
      held = mouse ? draggable(point) : null;
      return held && "pallet";
    },
    dragMap(from, to) {
      if (!model) return;
      const lens = lensNow();
      const point = groundAt(lens, from[0], from[1], camera.z);
      byHand();
      hovered = -1;
      canvas.style.cursor = "grabbing";
      setCamera(
        limited(heldAt(camera, lensFor, point, to[0], to[1]), model.bounds()),
      );
    },
    turnMap(dx, dy) {
      if (view === "2d") return;
      byHand();
      hovered = -1;
      canvas.style.cursor = "grabbing";
      setCamera({
        ...camera,
        yaw: camera.yaw - dx * 0.008,
        pitch: clamp(camera.pitch + dy * 0.006, PITCH.low, PITCH.high),
      });
    },
    pinch(from, to) {
      if (!model) return;
      byHand();
      const point = groundAt(lensNow(), ...from.middle, camera.z);
      const bend = to.angle - from.angle;
      const next = {
        ...camera,
        yaw:
          view === "3d"
            ? camera.yaw + Math.atan2(Math.sin(bend), Math.cos(bend))
            : camera.yaw,
        span: (camera.span * from.spread) / to.spread,
      };
      const bounds = model.bounds();
      setCamera(
        limited(
          heldAt(limited(next, bounds), lensFor, point, ...to.middle),
          bounds,
        ),
      );
    },
    dragPallet(point) {
      if (!held) return;
      if (!drag) {
        drag = { ...held, to: null, point };
        hovered = -1;
        pointer = null;
        canvas.style.cursor = "grabbing";
        events.onDragStart?.(drag.palletId, drag.from);
      }
      drag.point = point;
      const to = nodeAt(point)?.place.code ?? null;
      if (to !== drag.to) {
        drag.to = to;
        events.onDragOver?.(drag.palletId, drag.from, to);
      }
      draw();
    },
    dropPallet(point) {
      if (!drag) return;
      const { palletId, from } = drag;
      const to = point && (nodeAt(point)?.place.code ?? null);
      drag = null;
      cursorStyle("");
      events.onDragPallet?.(palletId, from, to);
      draw();
    },
    drawBox(box) {
      selectBox = box;
      draw();
    },
    endBox(box) {
      selectBox = null;
      draw();
      if (!box || !model) return;
      const lens = lensNow();
      const [left, top, right, bottom] = box;
      const codes = model.nodes
        .filter(({ visible, middle, box: at }) => {
          if (!visible) return false;
          const [x, y] = project(lens, middle[0], middle[1], at[2]);
          return x > left && x < right && y > top && y < bottom;
        })
        .map(({ place }) => place.code);
      events.onSelectArea?.(codes);
    },
    tap(point, additive, double) {
      if (!model) return;
      cursorStyle("");
      if (tool === "measure") {
        const at = floorPoint(model, lensNow(), ...point);
        tape = tape.length > 1 ? [at] : [...tape, at];
        cursor = at;
        tellMeasure();
        draw();
        return;
      }
      const node = nodeAt(point);
      if (double && node && !tool && !filter?.room) goTo(node);
      else pickNode(node, additive, point);
    },
    hover(point) {
      if (!model || !stage.width) return;
      if (tool === "measure") {
        cursor = point && floorPoint(model, lensNow(), ...point);
        tellMeasure();
        draw();
        return;
      }
      const node = point ? nodeAt(point) : undefined;
      const index = node?.index ?? -1;
      cursorStyle(node ? (point && draggable(point) ? "grab" : "pointer") : "");
      if (index !== hovered) events.onHover?.(node?.place.code ?? null);
      // The card follows the pointer.
      if (index >= 0 || hovered >= 0) draw();
      hovered = index;
      pointer = point;
    },
    wheel(factor, point) {
      if (model) zoom(factor, point);
    },
    key(name) {
      if (!model) return false;
      const middle: MapPoint = [stage.width / 2, stage.height / 2];
      const way = ARROWS[name];
      if (way) step(way);
      else if (name === "+" || name === "=") zoom(0.8, middle);
      else if (name === "-") zoom(1.25, middle);
      else if (name === "Enter") {
        const node = drawnNode(model.nodeOf(selected[0]));
        if (!node?.visible) return false;
        goTo(node);
      } else return false;
      return true;
    },
  };
  const input = listen(canvas, actions);

  /* ---------- Theme, fonts, lost graphics ---------- */

  const stopTheme = watchTheme(() => {
    palette = readPalette(canvas.parentElement ?? document.body);
    rebuild();
  });
  const fonts = canvas.ownerDocument.fonts as FontFaceSet | undefined;
  const fontsReady = () => {
    ink.forgetWidths();
    draw();
  };
  fonts?.addEventListener("loadingdone", fontsReady);
  function contextLost(event: Event) {
    event.preventDefault();
    lost = true;
    ready = false;
    events.onLost?.();
  }
  function contextBack() {
    try {
      painter = makePainter();
    } catch {
      // It came back unable to draw: whoever waits for it gives up.
      events.onLost?.();
      return;
    }
    lost = false;
    stale = "all";
    draw();
  }
  canvas.addEventListener("webglcontextlost", contextLost);
  canvas.addEventListener("webglcontextrestored", contextBack);

  /* ---------- From the outside ---------- */

  function sendChanges(from: MapModel, ranges: readonly BoxRange[] | null) {
    if (!ranges) stale = "all";
    else if (ranges.length && stale !== "all") {
      painter.patch(from, ranges);
      stale = "dims";
    }
    draw();
  }

  /** The floor on which these can be seen, from the one somebody chose. */
  function floorFor(nodes: readonly PlaceNode[]) {
    const base = chosenFloor ? chosenFloor.n : floor;
    const [first] = nodes;
    if (!first) return floor;
    const own = first.place.floor;
    if (base !== null)
      return nodes.some((node) => node.place.floor === base) ? base : own;
    const { back } = lensNow();
    // A floor above hides them, so it goes for a while.
    return nodes.every((node) => node.place.floor === own) &&
      nodes.some((node) => model!.coveredBy(node, back))
      ? own
      : null;
  }
  function turnToFloor(next: number | null) {
    chosenFloor ??= { n: floor };
    if (chosenFloor.n === next) chosenFloor = null;
    floorChanged(next);
    tellView();
  }

  function flyTo(codes: readonly string[]) {
    if (!model || !stage.width) {
      early = codes;
      return;
    }
    const all = nodesOf(codes);
    const wanted = floorFor(all);
    const other = wanted !== floor;
    if (other) turnToFloor(wanted);
    const seen = nodesOf(codes).filter((node) => node.visible);
    if (!seen.length) return;
    // While it flies to other places it does not stay where it is now.
    const passing = aim !== null && flight !== null;
    if (other || passing || !seen.every(easyToSee)) return aimAt(codes);
    // It stays, but a new size must not turn it back to what was shown before.
    if (aim) aim = codes;
    draw();
  }

  function setTool(next: MapTool | null) {
    tool = next;
    tape = [];
    cursor = null;
    selectBox = null;
    hovered = -1;
    cursorStyle("");
    draw();
  }

  return {
    setScene(scene) {
      const before = model?.scene;
      if (
        model &&
        before!.layout === scene.layout &&
        before!.key === scene.key
      ) {
        sendChanges(model, model.setStock(scene));
        return;
      }
      const other = before?.key !== scene.key;
      const { floors } = scene.layout;
      if (floor !== null && !floors.some(({ n }) => n === floor))
        floor = floors.length > 1 && view === "3d" ? null : floors[0]!.n;
      if (floor === null && (view === "2d" || floors.length === 1))
        floor = floors[0]!.n;
      hovered = -1;
      pointer = null;
      tape = [];
      model = new MapModel(scene, { floor, plan: planNow(), mode, palette });
      stale = "all";
      if (other) {
        chosenFloor = null;
        paintedCamera = null;
        refit();
      }
      draw();
      tellView();
    },
    setView(next) {
      if (next === view) return;
      view = next;
      if (!model) {
        camera = { ...camera, tilt: next === "3d" ? 1 : 0 };
        return;
      }
      // A plan shows one floor, so there is no "all floors" to go back to.
      if (next === "2d" && chosenFloor?.n === null) chosenFloor = null;
      if (next === "2d" && floor === null)
        // The one somebody is working on.
        floorChanged(
          model.nodeOf(selected[0] ?? aim?.[0])?.place.floor ??
            model.layout.floors[0]!.n,
        );
      tellView();
      if (!moved) return refit(TIME.view);
      const aside = Math.abs(Math.sin(camera.yaw)) > 0.5 ? 0.36 : -0.36;
      fly(
        next === "3d"
          ? { tilt: 1, yaw: camera.yaw + aside, pitch: PITCH.start }
          : {
              tilt: 0,
              yaw: straightYaw(),
              pitch: PITCH.start,
              z: model.floorAt(floor!).z,
            },
        TIME.view,
      );
    },
    setFloor(key) {
      const next = numberOf(key);
      if (next === floor || (next === null && view === "2d")) return;
      chosenFloor = null;
      if (!model) {
        floor = next;
        return;
      }
      floorChanged(next);
      tellView();
      refit(TIME.floor);
    },
    setMode(next) {
      if (next === mode) return;
      mode = next;
      rebuild();
    },
    setFilter(next) {
      filter = next;
      marksChanged();
    },
    setLabels(next) {
      labels = next;
      draw();
    },
    setShow(next) {
      show = next;
      draw();
    },
    setTool,
    select(codes) {
      selected = codes;
      marksChanged();
    },
    flyTo,
    rest() {
      if (chosenFloor) turnToFloor(chosenFloor.n);
      if (!aim) return;
      if (!own) return refit();
      const { x, y, z, span } = own;
      aim = null;
      fly({ x, y, z, span }, TIME.fly);
    },
    fit: () => refit(),
    zoomBy(factor) {
      if (!model) return;
      byHand();
      const { span } = limited(
        { ...camera, span: camera.span / factor },
        model.bounds(),
      );
      fly({ span }, TIME.step);
    },
    rotateBy(degrees = view === "3d" ? 45 : 90) {
      if (!model) return;
      // Pressed twice, it turns twice, also while it still turns.
      const from = view === "3d" ? turned() : straightYaw();
      const yaw = from + (degrees * Math.PI) / 180;
      fly(
        moved
          ? { yaw }
          : fitted(
              lensFor,
              model.bounds(),
              model.corners(),
              view === "3d" ? 1 : 0,
              yaw,
            ),
        TIME.turn,
      );
    },
    setRoute(next) {
      route = next;
      draw();
    },
    setArrows(next) {
      arrows = next;
      draw();
    },
    setGhosts(next) {
      ghosts = next;
      draw();
    },
    setPicked(next) {
      picked = next;
      marksChanged();
    },
    setHighlight(next) {
      if (next === highlight) return;
      lift.start();
      highlight = next;
      draw();
    },
    resize(width, height) {
      if (!width || !height) return;
      const first = !stage.width;
      stage = { width, height };
      quality.reset();
      ink.resize(width, height, setPixels(inkCanvas, 1));
      if (model && !moved) {
        const yaw = camera.yaw;
        // A flight that is under way goes to where it fits now.
        if (flight) refit();
        else
          camera = first
            ? best(view)
            : fitted(
                lensFor,
                model.bounds(),
                model.corners(),
                view === "3d" ? 1 : 0,
                yaw,
              );
      } else if (aim && flight) fly(viewOfAim(), TIME.fly);
      else if (aim) camera = { ...camera, ...viewOfAim() };
      if (first && early.length) flyTo(early);
      // At once: a canvas is empty after its size changed.
      if (queued) cancelAnimationFrame(queued);
      whole = true;
      frame(performance.now());
    },
    inspect: () => ({
      software: painter.software,
      boxes: model?.boxes.count ?? 0,
      frameMs,
      quality: quality.level,
      view: { view, floor: floor === null ? null : String(floor) },
      at(code) {
        const node = model?.nodeOf(code);
        return node?.visible
          ? project(lensNow(), ...node.middle, node.box[5])
          : null;
      },
    }),
    dispose() {
      disposed = true;
      if (queued) cancelAnimationFrame(queued);
      input.stop();
      stopTheme();
      quality.dispose();
      fonts?.removeEventListener("loadingdone", fontsReady);
      canvas.removeEventListener("webglcontextlost", contextLost);
      canvas.removeEventListener("webglcontextrestored", contextBack);
      painter.dispose();
    },
  };
}
