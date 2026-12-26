/**
 * Which layout in code belongs to which warehouse, and what each one becomes
 * in the tables. Nothing here reads the database.
 */
import {
  compileLayout,
  LayoutError,
  type CompiledLayout,
  type LayoutApi,
} from "./language";
import { fg1 } from "./layouts/fg1";
import { mainHall } from "./layouts/mainHall";
import { pd } from "./layouts/pd";
import { sampleOdd } from "./layouts/sampleOdd";
import { sampleRacks } from "./layouts/sampleRacks";
import { sb } from "./layouts/sb";
import { drawingRow, floorRow, placeRow } from "./rows";
import { ringArea } from "./shape";

export interface LayoutPlan {
  readonly key: string;
  /** The building it draws, unique in its warehouse. */
  readonly buildingCode: string;
  readonly name: { readonly th: string; readonly en: string };
  readonly define: (api: LayoutApi) => void;
}

/** Sizes measured on site, in metres, by the name of their `measure()`. */
export type MeasuredSizes = Readonly<Record<string, number>>;

const same = (name: string) => ({ th: name, en: name });

/** The buildings of the factory. F1 and F2 are floors of one hall. */
const FACTORY: readonly LayoutPlan[] = [
  {
    key: "main-hall",
    buildingCode: "F1-F2",
    name: same("F1 + F2"),
    define: mainHall,
  },
  { key: "fg1", buildingCode: "FG1", name: same("FG1"), define: fg1 },
  { key: "pd", buildingCode: "PD", name: same("PD"), define: pd },
  {
    key: "sb",
    buildingCode: "SB",
    name: { th: "SB · แร็กหลังคลัง", en: "SB · racks behind the hall" },
    define: sb,
  },
];
const SAMPLES: readonly LayoutPlan[] = [
  {
    key: "sample-racks",
    buildingCode: "SAMPLE-RACKS",
    name: { th: "ตัวอย่าง: ชั้นวาง 2 ชั้น", en: "Sample: racks, 2 floors" },
    define: sampleRacks,
  },
  {
    key: "sample-odd",
    buildingCode: "SAMPLE-ODD",
    name: { th: "ตัวอย่าง: อาคารผนังเฉียง", en: "Sample: walls at an angle" },
    define: sampleOdd,
  },
];

/** The factory's warehouse, the same one the FG1 and PD imports were for. */
export const FACTORY_SITE = {
  clerkOrganizationId: "org_3Je6JpUXsjAZcHyLD5lodjFdLmQ",
  warehouseCode: "TG-OPT",
} as const;
/** The warehouse `pnpm dev:seed` makes. */
export const LOCAL_WAREHOUSE_CODE = "LOCAL-DEMO";

/**
 * The layouts of one warehouse. `localSeed` is true only on a developer's own
 * deployment: there the seeded warehouse gets every layout and the samples.
 */
export function plansFor(site: {
  readonly clerkOrganizationId: string;
  readonly warehouseCode: string;
  readonly localSeed: boolean;
}): readonly LayoutPlan[] {
  if (
    site.clerkOrganizationId === FACTORY_SITE.clerkOrganizationId &&
    site.warehouseCode === FACTORY_SITE.warehouseCode
  )
    return FACTORY;
  return site.localSeed && site.warehouseCode === LOCAL_WAREHOUSE_CODE
    ? [...FACTORY, ...SAMPLES]
    : [];
}

/** Text that is the same for the same data, whatever the order of its keys. */
export function stableText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableText).join(",")}]`;
  if (value === null || typeof value !== "object")
    return JSON.stringify(value) ?? "null";
  return `{${Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableText(v)}`)
    .join(",")}}`;
}

/** A short fingerprint (cyrb53). It tells versions apart, nothing more. */
function fingerprint(text: string) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a =
    Math.imul(a ^ (a >>> 16), 2246822507) ^
    Math.imul(b ^ (b >>> 13), 3266489909);
  b =
    Math.imul(b ^ (b >>> 16), 2246822507) ^
    Math.imul(a ^ (a >>> 13), 3266489909);
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return hex(b) + hex(a);
}

const round = (area: number) => Math.round(Math.abs(area));

/** A layout as the rows of its building. */
export function planRows(layout: CompiledLayout) {
  const floors = layout.floors.map((floor) => {
    const gross =
      round(floor.shape ? ringArea(floor.shape) : floor.w * floor.d) -
      (floor.holes ?? []).reduce((sum, hole) => sum + round(ringArea(hole)), 0);
    // Levels of a rack stand above each other, so only the lowest takes floor.
    const usable = Math.min(
      gross,
      layout.places
        .filter((p) => p.floor === floor.n && p.level <= 1)
        .reduce((sum, p) => sum + p.w * p.d, 0),
    );
    return {
      ...floorRow(floor),
      grossAreaSqMm: gross,
      reservedAreaSqMm: gross - usable,
      usableAreaSqMm: usable,
    };
  });
  const total = (
    field: "grossAreaSqMm" | "reservedAreaSqMm" | "usableAreaSqMm",
  ) => floors.reduce((sum, floor) => sum + floor[field], 0);
  const rows = {
    building: {
      widthMm: layout.w,
      depthMm: layout.d,
      defaultFloorHeightMm: layout.h,
      floorCount: floors.length,
      totalHeightMm: Math.max(...layout.floors.map((f) => f.z + f.h)),
      grossAreaSqMm: total("grossAreaSqMm"),
      reservedAreaSqMm: total("reservedAreaSqMm"),
      usableAreaSqMm: total("usableAreaSqMm"),
    },
    floors,
    places: layout.places.map((place, i) => ({
      code: place.code,
      floor: place.floor,
      row: placeRow(place, i),
    })),
    drawing: drawingRow(layout),
  };
  return { ...rows, revision: fingerprint(stableText(rows)) };
}
export type PlanRows = ReturnType<typeof planRows>;
export type PlanPlace = PlanRows["places"][number];
export type PlanFloor = PlanRows["floors"][number];

/** The plan with these sizes, or null when it cannot be drawn with them. */
export function compilePlan(
  plan: Pick<LayoutPlan, "define">,
  measured: MeasuredSizes = {},
): CompiledLayout | null {
  try {
    return compileLayout(plan.define, measured);
  } catch (error) {
    if (error instanceof LayoutError) return null;
    throw error;
  }
}
