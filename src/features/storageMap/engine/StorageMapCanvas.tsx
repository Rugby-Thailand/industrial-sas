"use client";

import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { createStorageMap } from "./createMap";
import type {
  MapArrow,
  MapCanDrag,
  MapEvents,
  MapFilter,
  MapGhosts,
  MapLabels,
  MapMode,
  MapRoute,
  MapScene,
  MapShow,
  MapTool,
  MapView,
  StorageMapHandle,
  StorageMapOptions,
} from "./types";

/** After this the graphics card is not coming back by itself. */
const LOST_MS = 3000;
const NO_CODES: readonly string[] = [];
const NO_PALLETS: ReadonlySet<string> = new Set();
const NO_ARROWS: readonly MapArrow[] = [];

export interface StorageMapCanvasProps extends MapEvents {
  readonly scene: MapScene;
  readonly view: MapView;
  /** The key of a floor, or null for all of them. */
  readonly floor: string | null;
  readonly mode: MapMode;
  readonly show: MapShow;
  readonly labels: MapLabels;
  /** What a screen reader calls the map, with its keys. */
  readonly name: string;
  /** What is selected, in words. */
  readonly facts: readonly string[];
  readonly filter?: MapFilter | null | undefined;
  readonly tool?: MapTool | null | undefined;
  readonly selected?: readonly string[] | undefined;
  readonly picked?: ReadonlySet<string> | undefined;
  readonly highlight?: string | null | undefined;
  readonly route?: MapRoute | null | undefined;
  readonly arrows?: readonly MapArrow[] | undefined;
  readonly ghosts?: MapGhosts | null | undefined;
  readonly canDrag?: MapCanDrag | undefined;
  /** Paint without the graphics card. */
  readonly software?: boolean | undefined;
  /** For the camera: fit, zoom, turn, fly to a place. */
  readonly onHandle?: ((handle: StorageMapHandle | null) => void) | undefined;
  readonly className?: string | undefined;
}

/**
 * The map with its names. It fills its parent, which needs a height. Load it
 * without server rendering: it is drawn by the browser only.
 */
export function StorageMapCanvas(props: StorageMapCanvasProps) {
  const {
    scene,
    view,
    floor,
    mode,
    show,
    labels,
    name,
    facts,
    filter = null,
    tool = null,
    selected = NO_CODES,
    picked = NO_PALLETS,
    highlight = null,
    route = null,
    arrows = NO_ARROWS,
    ghosts = null,
    software = false,
    className,
  } = props;
  const factsId = useId();
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ink = useRef<HTMLCanvasElement>(null);
  const map = useRef<StorageMapHandle>(null);
  const latest = useRef(props);
  /** A canvas keeps its kind for life, so painting without WebGL is a new one. */
  const [gaveUp, setGaveUp] = useState(false);
  const painter = software || gaveUp ? "software" : "webgl";

  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const wait = () => {
      clearTimeout(waiting);
      waiting = setTimeout(() => {
        // Nothing is drawn while the tab is hidden, so that does not count.
        if (document.hidden)
          document.addEventListener("visibilitychange", wait, { once: true });
        else setGaveUp(true);
      }, LOST_MS);
    };
    const stopWaiting = () => {
      clearTimeout(waiting);
      document.removeEventListener("visibilitychange", wait);
    };
    const now = latest.current;
    const options: StorageMapOptions = {
      ink: ink.current!,
      labels: now.labels,
      view: now.view,
      floor: now.floor,
      mode: now.mode,
      show: now.show,
      software: painter === "software",
      canDrag: (palletId, code) =>
        latest.current.canDrag?.(palletId, code) ?? false,
      events: {
        onPick: (...args) => latest.current.onPick?.(...args),
        onSelectArea: (...args) => latest.current.onSelectArea?.(...args),
        onHover: (...args) => latest.current.onHover?.(...args),
        onDragStart: (...args) => latest.current.onDragStart?.(...args),
        onDragOver: (...args) => latest.current.onDragOver?.(...args),
        onDragPallet: (...args) => latest.current.onDragPallet?.(...args),
        onView: (...args) => latest.current.onView?.(...args),
        onMeasure: (...args) => latest.current.onMeasure?.(...args),
        onReady: () => {
          stopWaiting();
          latest.current.onReady?.();
        },
        onLost: () => {
          stopWaiting();
          wait();
          latest.current.onLost?.();
        },
      },
    };
    let handle: StorageMapHandle;
    try {
      handle = createStorageMap(canvas.current!, options);
    } catch (error) {
      if (painter === "software") throw error;
      // This graphics card cannot draw it. The next canvas does without.
      waiting = setTimeout(() => setGaveUp(true));
      return () => clearTimeout(waiting);
    }
    map.current = handle;
    now.onHandle?.(handle);
    const size = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      handle.resize(width, height);
    });
    size.observe(host.current!);
    return () => {
      stopWaiting();
      size.disconnect();
      latest.current.onHandle?.(null);
      map.current = null;
      handle.dispose();
    };
  }, [painter]);

  // Each runs again for a new painter, which knows nothing yet.
  useEffect(() => map.current?.setScene(scene), [painter, scene]);
  useEffect(() => map.current?.setMode(mode), [painter, mode]);
  useEffect(() => map.current?.setFilter(filter), [painter, filter]);
  useEffect(() => map.current?.select(selected), [painter, selected]);
  useEffect(() => map.current?.setView(view), [painter, view]);
  useEffect(() => map.current?.setFloor(floor), [painter, floor]);
  useEffect(() => map.current?.setLabels(labels), [painter, labels]);
  useEffect(() => map.current?.setShow(show), [painter, show]);
  useEffect(() => map.current?.setTool(tool), [painter, tool]);
  useEffect(() => map.current?.setPicked(picked), [painter, picked]);
  useEffect(() => map.current?.setHighlight(highlight), [painter, highlight]);
  useEffect(() => map.current?.setRoute(route), [painter, route]);
  useEffect(() => map.current?.setArrows(arrows), [painter, arrows]);
  useEffect(() => map.current?.setGhosts(ghosts), [painter, ghosts]);

  return (
    <div
      ref={host}
      className={cn("relative size-full overflow-hidden", className)}
    >
      <canvas
        key={painter}
        ref={canvas}
        // The arrow keys belong to the map, not to a screen reader.
        role="application"
        tabIndex={0}
        aria-label={name}
        aria-describedby={factsId}
        className="absolute inset-0 block size-full cursor-grab touch-none -outline-offset-2"
      />
      <canvas
        ref={ink}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 block size-full"
      />
      <ul id={factsId} aria-live="polite" className="sr-only">
        {facts.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
    </div>
  );
}
