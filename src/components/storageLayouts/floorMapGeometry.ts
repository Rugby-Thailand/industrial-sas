import type { StorageZoneRow } from "@/lib/convex/storageLayoutApi";
import { locationInventory } from "@/lib/storageLayouts/locationSelectors";
import {
  AISLE_AREA_COLOR,
  resolveAreaColor,
} from "@/lib/storageLayouts/areaColors";
export interface Area {
  readonly areaKind?: "AISLE" | "PLATFORM" | "STAIRS" | "NO_STORAGE";
  readonly displayHeightMm?: number;
  readonly color?: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly label: string;
}
export const m = (value: number) => Number((value / 1000).toFixed(3));
/** Union of the floor and the optional building footprint in floor coordinates. */
export function floorPlanBounds(
  floor: {
    widthMm: number;
    depthMm: number;
    baseWidthMm: number;
    baseDepthMm: number;
    offsetXMm: number;
    offsetYMm: number;
  },
  reference: boolean,
) {
  const xMm = reference ? Math.min(0, -floor.offsetXMm) : 0;
  const yMm = reference ? Math.min(0, -floor.offsetYMm) : 0;
  return {
    xMm,
    yMm,
    widthMm:
      (reference
        ? Math.max(floor.widthMm, floor.baseWidthMm - floor.offsetXMm)
        : floor.widthMm) - xMm,
    depthMm:
      (reference
        ? Math.max(floor.depthMm, floor.baseDepthMm - floor.offsetYMm)
        : floor.depthMm) - yMm,
  };
}
export const floorZoneUnitCount = (zone: StorageZoneRow) =>
  locationInventory(zone).units;
/** Counts stay in the inspector; the plan communicates state with fill and line. */
export function floorZoneState(zone: StorageZoneRow) {
  const inventory = locationInventory(zone);
  if (inventory.incomplete) return "unknown";
  if (inventory.reserved > 0)
    return inventory.stored > 0 ? "mixed" : "reserved";
  return inventory.units > 0 ? "stored" : "empty";
}
export const hasUnmeasuredInventory = (zone: StorageZoneRow) =>
  locationInventory(zone).measuredAreaPartial;
// Zoom level from which storage positions show their labels when they fit.
export const labelZoom = 2;
export const planColors = {
  storage: "var(--plan-empty)",
  storageBorder: "var(--plan-wall)",
  storageLabel: "var(--plan-text)",
  aisle: "var(--scene-aisle)",
  // Fixed in both themes: racks and their edges, 3D area outlines, and
  // labels in dark ink on a light halo, or white on a dark chip.
  rack: "var(--scene-rack)",
  rackSelected: "var(--scene-rack-selected)",
  rackEdge: "var(--scene-rack-edge)",
  areaEdge: "var(--scene-area-edge)",
  labelInk: "var(--scene-label-ink)",
  labelHalo: "var(--scene-label-halo)",
  chip: "var(--scene-label-ink)",
  chipInk: "var(--scene-chip-ink)",
} as const;
// A hex value, so groupedAreas can key and the legend can compute contrast.
export const visualAreaColor = (area: Area) =>
  area.areaKind === "AISLE" ? AISLE_AREA_COLOR : area.color;
export const pdGroupCode = (code: string) =>
  code.match(/^((?:PD|F1|F2|SB)-L\d+)-\d+$/)?.[1];
export const pdCells = (zones: readonly StorageZoneRow[]) =>
  zones.filter((zone) => pdGroupCode(zone.code) !== undefined);
export const isAisleBlock = (block: Area) =>
  /^(?:พื้นที่ทางเดิน|ทางเดิน|(?:main\s+)?aisle|walkway)/i.test(
    block.label.trim(),
  );
function areaCategory(label: string) {
  const head = label.split(/[·:]/)[0]!.trim();
  return (
    head
      .replace(/\s+(?:PD|F1|F2|SB)-L[\d.]+.*$/i, "")
      .replace(/\s+\d+(?:\.\d+)?(?:\s*(?:m|ม\.?))?.*$/i, "")
      .trim() || head
  );
}
export function groupedAreas(areas: readonly Area[]) {
  const groups = new Map<
    string,
    { label: string; color: string | undefined; count: number }
  >();
  for (const area of areas) {
    const label = areaCategory(area.label);
    const color = visualAreaColor(area);
    const key = `${resolveAreaColor(color)}:${label}`;
    const existing = groups.get(key);
    if (existing) existing.count += 1;
    else groups.set(key, { label, color, count: 1 });
  }
  return [...groups.values()];
}
export function adjacentZone(
  zones: readonly StorageZoneRow[],
  current: StorageZoneRow,
  key: string,
  project: (zone: StorageZoneRow) => { x: number; y: number } = (zone) => ({
    x: zone.xMm + zone.widthMm / 2,
    y: zone.yMm + zone.depthMm / 2,
  }),
) {
  const horizontal = key === "ArrowLeft" || key === "ArrowRight";
  const sign = key === "ArrowRight" || key === "ArrowDown" ? 1 : -1;
  const center = project(current);
  return zones
    .filter((zone) => zone.zoneId !== current.zoneId)
    .map((zone) => {
      const point = project(zone);
      const dx = point.x - center.x;
      const dy = point.y - center.y;
      const along = (horizontal ? dx : dy) * sign;
      const across = Math.abs(horizontal ? dy : dx);
      return { zone, along, score: along + across * 4 };
    })
    .filter(({ along }) => along > 0)
    .sort((a, b) => a.score - b.score)[0]?.zone;
}
export function groupBounds(zones: readonly StorageZoneRow[]) {
  return {
    xMm: Math.min(...zones.map((zone) => zone.xMm)),
    yMm: Math.min(...zones.map((zone) => zone.yMm)),
    widthMm:
      Math.max(...zones.map((zone) => zone.xMm + zone.widthMm)) -
      Math.min(...zones.map((zone) => zone.xMm)),
    depthMm:
      Math.max(...zones.map((zone) => zone.yMm + zone.depthMm)) -
      Math.min(...zones.map((zone) => zone.yMm)),
  };
}
