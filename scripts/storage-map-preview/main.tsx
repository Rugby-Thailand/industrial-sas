/** The map alone, with made-up stock and every control. See README.md. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/Segmented";
import type { PlaceState } from "../../convex/model/stock/board";
import { freeSeats } from "../../convex/model/stock/fit";
import {
  daysInStock,
  DEFAULT_FULL_PERCENT,
  floorKey,
  legendOf,
  lookOf,
  MapControls,
  MapLegend,
  planRoute,
  StorageMapCanvas,
  type LegendKey,
  type LookRules,
  type MapArrow,
  type MapControlLabels,
  type MapEvents,
  type MapFilter,
  type MapGhosts,
  type MapLabels,
  type MapLegendLabels,
  type MapMeasurement,
  type MapMode,
  type MapPlaceLook,
  type MapRoute,
  type MapTool,
  type MapView,
  type StorageMapHandle,
} from "../../src/features/storageMap/engine";
import {
  BUILDINGS,
  buildingOf,
  NOW,
  TODAY,
  type BuildingKey,
} from "./synthetic";
import "../../src/app/globals.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle(
  "dark",
  params.get("theme") === "dark",
);

/** For `capture.mjs`: the handle, what the map told us, and when it was ready. */
const bench = {
  map: null as StorageMapHandle | null,
  events: [] as [name: string, ...args: unknown[]][],
  readyMs: 0,
  planRoute,
  layout: null as ReturnType<typeof buildingOf>["layout"] | null,
};
declare global {
  interface Window {
    __bench: typeof bench;
  }
}
window.__bench = bench;
const note = (name: string, ...args: unknown[]) =>
  bench.events.push([name, ...args]);

const SHOW = { names: true, sizes: true, areas: true };
const AREAS: Readonly<Record<string, string>> = {
  closed: "No storage",
  platform: "Platform",
  stairs: "Stairs",
  lift: "Lift",
  desk: "Desk",
  water: "Water",
  board: "Board",
  door: "Door",
};
const CONTROLS: MapControlLabels = {
  view: "View",
  flat: "2D",
  solid: "3D",
  floor: "Floor",
  allFloors: "All",
  camera: "Camera",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  rotate: "Turn the map",
  fit: "Show the whole floor",
  tools: "Tools",
  select: "Select several spots",
  measure: "Measure",
};
const LEGEND: Readonly<Record<LegendKey, string>> = {
  empty: "Empty",
  closed: "Closed",
  stored: "Stored",
  reserved: "Reserved",
  out: "Leaving",
  hold: "On hold",
  "full-0": "Empty",
  "full-1": "Under half",
  "full-2": "Half or more",
  "full-3": "Nearly full",
  "full-4": "Full",
  "age-0": "New",
  "age-1": "1 month",
  "age-2": "2 months",
  "age-3": "Old",
  "expiry-0": "No date",
  "expiry-1": "Later",
  "expiry-2": "Soon",
  "expiry-3": "Expired",
};
const LEGEND_LABELS: MapLegendLabels = {
  mode: "Colour by",
  modes: {
    stock: "Stock",
    fullness: "Fullness",
    age: "Age",
    expiry: "Expiry",
  },
  only: "Show only",
  entry: (key) => LEGEND[key],
  count: (count) => count.toLocaleString("en"),
};

const startKey = BUILDINGS.find((key) => key === params.get("building"));

/** One spot, with one pallet more or less. */
function withPallet(
  states: ReadonlyMap<string, PlaceState>,
  palletId: string,
  from: string,
  to: string,
) {
  const source = states.get(from)!;
  const target = states.get(to)!;
  const seat = source.seats.find(({ pallet }) => pallet.id === palletId);
  const [free] = freeSeats(target);
  if (!seat || !free || from === to) return states;
  return new Map(states)
    .set(from, { ...source, seats: source.seats.filter((s) => s !== seat) })
    .set(to, { ...target, seats: [...target.seats, { ...seat, ...free }] });
}

function Bench() {
  const [key, setKey] = useState<BuildingKey>(startKey ?? "hall");
  const building = useMemo(() => buildingOf(key), [key]);
  const [stock, setStock] = useState({ building, states: building.states });
  // Another building brings its own stock.
  if (stock.building !== building)
    setStock({ building, states: building.states });
  const { states } = stock;
  const { layout } = building;

  const [view, setView] = useState<MapView>(
    params.get("view") === "2d" ? "2d" : "3d",
  );
  const [floor, setFloor] = useState<string | null>(
    params.get("floor") || null,
  );
  const [mode, setMode] = useState<MapMode>("stock");
  const [only, setOnly] = useState<LegendKey | null>(null);
  const [tool, setTool] = useState<MapTool | null>(null);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [route, setRoute] = useState<MapRoute | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [measured, setMeasured] = useState<MapMeasurement | null>(null);
  const [map, setMap] = useState<StorageMapHandle | null>(null);

  const rules = useMemo<LookRules>(
    () => ({
      mode,
      now: NOW,
      today: TODAY,
      fullPercent: DEFAULT_FULL_PERCENT,
      oldDays: 90,
      soonDays: 30,
    }),
    [mode],
  );
  // The map compares looks by reference, so an unchanged spot keeps its own.
  const [cache] = useState(
    () => new WeakMap<PlaceState, { rules: LookRules; look: MapPlaceLook }>(),
  );
  const places = useMemo(() => {
    const looks = new Map<string, MapPlaceLook>();
    for (const [code, state] of states) {
      let known = cache.get(state);
      if (known?.rules !== rules) {
        known = { rules, look: lookOf(state, rules) };
        cache.set(state, known);
      }
      looks.set(code, known.look);
    }
    return looks;
  }, [states, rules, cache]);
  const scene = useMemo(() => ({ key, layout, places }), [key, layout, places]);

  const entries = useMemo(
    () =>
      legendOf(
        layout.places
          .filter((place) => floor === null || String(place.floor) === floor)
          .map(({ code }) => places.get(code)!),
        mode,
      ),
    [layout, places, floor, mode],
  );
  const filter = useMemo<MapFilter | null>(() => {
    if (choosing)
      return {
        room: new Map(
          [...places].map(([code, look]) => [
            code,
            look.closed ? 0 : look.capacity - look.stored - look.planned,
          ]),
        ),
      };
    return only ? { legend: only } : null;
  }, [choosing, only, places]);
  const ghosts = useMemo<MapGhosts | null>(() => {
    const [code] = selected;
    if (!choosing || code === undefined || selected.length > 1) return null;
    const state = states.get(code);
    if (!state) return null;
    return {
      code,
      seats: freeSeats(state)
        .slice(0, 2)
        .map((seat) => ({ ...seat, heightMm: 1200 })),
    };
  }, [choosing, selected, states]);
  const arrows = useMemo<MapArrow[]>(() => {
    const [a, b, c] = layout.places.filter((_, i) => i % 7 === 3);
    return a && b && c
      ? [
          { from: a.code, to: b.code, kind: "underway" },
          { from: b.code, to: c.code, kind: "planning" },
        ]
      : [];
  }, [layout]);

  const labels = useMemo<MapLabels>(
    () => ({
      area: ({ label, kind }) =>
        (typeof label === "object" ? label.en : label) ?? AREAS[kind] ?? null,
      metres: (value, digits) => `${value.toFixed(digits)} m`,
      closed: (name) => `${name} closed`,
      room: (count) => `+${count}`,
      card(codes) {
        const looks = codes.map((code) => places.get(code)!);
        const stored = looks.reduce((sum, look) => sum + look.stored, 0);
        const room = looks.reduce((sum, look) => sum + look.capacity, 0);
        const oldest = Math.max(
          0,
          ...codes.flatMap((code) =>
            states
              .get(code)!
              .seats.map(({ pallet }) => daysInStock(pallet.since, NOW)),
          ),
        );
        return [
          { text: looks.map(({ name }) => name).join(", ") },
          { text: `${stored} of ${room} pallets` },
          ...(oldest ? [{ text: `Oldest ${oldest} days`, quiet: true }] : []),
        ];
      },
      drag(_, to) {
        const full = to !== null && freeSeats(states.get(to)!).length === 0;
        return {
          text: to === null ? "Drop on a spot" : full ? "Full" : `To ${to}`,
          refused: to === null || full,
        };
      },
    }),
    [places, states],
  );

  const events: MapEvents = {
    onPick(code, pick) {
      note("pick", code, pick);
      if (!pick.additive)
        return setSelected(code === null ? [] : pick.codes.slice(0, 1));
      setSelected((now) =>
        pick.codes.every((c) => now.includes(c))
          ? now.filter((c) => !pick.codes.includes(c))
          : [...new Set([...now, ...pick.codes])],
      );
    },
    onSelectArea(codes) {
      note("area", codes);
      setSelected(codes);
    },
    onHover: (code) => note("hover", code),
    onDragStart: (...args) => note("dragStart", ...args),
    onDragOver: (...args) => note("dragOver", ...args),
    onDragPallet(palletId, from, to) {
      note("drop", palletId, from, to);
      if (to !== null)
        setStock({ building, states: withPallet(states, palletId, from, to) });
    },
    onView(state) {
      note("view", state);
      setView(state.view);
      setFloor(state.floor);
    },
    onMeasure: setMeasured,
    onLost: () => note("lost"),
    onReady() {
      bench.readyMs ||= performance.now() - started;
      note("ready");
    },
  };
  const onHandle = useCallback((handle: StorageMapHandle | null) => {
    bench.map = handle;
    setMap(handle);
  }, []);
  useEffect(() => {
    bench.layout = layout;
  }, [layout]);

  const facts = selected.map((code) => {
    const look = places.get(code)!;
    return `${look.name}: ${look.stored} of ${look.capacity} pallets`;
  });
  const canvas = (
    <StorageMapCanvas
      {...events}
      scene={scene}
      view={view}
      floor={floor}
      mode={mode}
      show={SHOW}
      labels={labels}
      name="Storage map. Use the arrow keys to go from spot to spot, plus and minus to zoom, Enter to fly to the spot."
      facts={facts}
      filter={filter}
      tool={tool}
      selected={selected}
      route={route}
      arrows={params.has("arrows") ? arrows : undefined}
      ghosts={ghosts}
      canDrag={() => true}
      software={params.has("soft")}
      onHandle={onHandle}
    />
  );
  // For pictures: the map and nothing else.
  if (params.has("bare")) return <div className="h-dvh">{canvas}</div>;
  return (
    <div className="flex h-dvh flex-col gap-2 p-2">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label="Building"
          value={key}
          options={BUILDINGS.map((value) => ({ value, label: value }))}
          onValueChange={(next) => {
            setSelected([]);
            setRoute(null);
            setKey(next);
          }}
        />
        <Button
          variant="outline"
          onClick={() =>
            setRoute(route ? null : (planRoute(layout, selected) ?? null))
          }
        >
          {route ? `Hide route, ${Math.round(route.metres)} m` : "Route"}
        </Button>
        <Button
          variant="outline"
          aria-pressed={choosing}
          onClick={() => setChoosing(!choosing)}
        >
          Choose a spot
        </Button>
        <Button
          variant="outline"
          onClick={() => document.documentElement.classList.toggle("dark")}
        >
          Theme
        </Button>
      </div>
      <MapControls
        labels={CONTROLS}
        map={map}
        view={view}
        onViewChange={setView}
        floors={layout.floors.map((f) => ({
          key: floorKey(f),
          label: f.name ?? String(f.n),
        }))}
        floor={floor}
        onFloorChange={setFloor}
        tool={tool}
        onToolChange={setTool}
      />
      <MapLegend
        labels={LEGEND_LABELS}
        mode={mode}
        onModeChange={(next) => {
          setOnly(null);
          setMode(next);
        }}
        entries={entries}
        only={only}
        onOnlyChange={setOnly}
        note={
          choosing
            ? "Bright spots have room"
            : tool === "measure"
              ? measured?.metres
                ? `${measured.metres.toFixed(2)} m`
                : "Click two points"
              : null
        }
      />
      <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-border">
        {canvas}
      </div>
    </div>
  );
}

/** Counts everything: the layout, the stock, the colours, the first picture. */
const started = performance.now();
createRoot(document.getElementById("root")!).render(<Bench />);
