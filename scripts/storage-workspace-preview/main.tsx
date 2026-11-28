import { Profiler, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import {
  FloorMap,
  type FloorMapProps,
} from "@/components/storageLayouts/FloorMap";
import { WorkspaceFloorSelector } from "@/features/storageLayouts/WorkspaceFloorSelector";
import { PrintFloorLabels } from "@/features/storageLayouts/FloorLabels";
import { EnvironmentProvider } from "@/components/providers/EnvironmentProvider";
import { floorMapDemo } from "../../tests/fixtures/storage-floor-demo-data";
import type { StorageFloorRow } from "@/lib/convex/storageLayoutApi";
import { fg1ApprovedPlan } from "../../convex/model/storageLayout/fg1ApprovedPlan";
import { pdApprovedPlan } from "../../convex/model/storageLayout/pdApprovedPlan";
import { messagesFor } from "@/i18n/messages";
import "../../src/app/globals.css";
declare global {
  interface Window {
    __storageWorkspaceProfile: { phase: string; actualDuration: number }[];
  }
}
window.__storageWorkspaceProfile = [];
declare const __STORAGE_REFERENCE_LAYOUTS__: FloorMapProps[] | null;

/**
 * Named, no-write practice scenarios (UX-161), shown with `?scenarios=1`.
 * Sandbox only: this harness has no Convex, auth or inventory, and every
 * target is synthetic demo data. Control names come from the same message
 * keys as the production map and its Layout help.
 */
function PracticeScenarios({
  code,
  otherFloor,
}: {
  readonly code: string;
  readonly otherFloor: number;
}) {
  const t = useTranslations("StorageLayouts");
  const steps = [
    [
      t("layoutActions.practice.find", { code }),
      t("layoutActions.help.mapFind", { search: t("locationTable.search") }),
    ],
    [t("layoutActions.practice.select"), t("layoutActions.help.mapSelect")],
    [t("layoutActions.practice.move"), t("layoutActions.help.mapMove")],
    [
      t("layoutActions.practice.view"),
      t("layoutActions.help.mapView", {
        zoomIn: t("mapZoomIn"),
        zoomOut: t("mapZoomOut"),
        fit: t("mapFit"),
        display: t("mapDisplayOptions"),
      }),
    ],
    [
      t("layoutActions.practice.floors", { floor: otherFloor }),
      t("layoutActions.help.mapFloors", { floors: t("floorSelector") }),
    ],
  ] as const;
  return (
    <section
      aria-labelledby="practice-title"
      data-testid="practice-scenarios"
      data-target-code={code}
      className="mb-3 rounded-lg border border-border p-3 text-sm"
    >
      <h2 id="practice-title" className="font-semibold">
        {t("layoutActions.practice.title")}
      </h2>
      <p className="text-xs text-muted">{t("layoutActions.practice.note")}</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        {steps.map(([name, how]) => (
          <li key={name}>
            <span className="font-medium">{name}</span>
            <span className="text-muted"> · {how}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
function App() {
  const locale =
    new URLSearchParams(window.location.search).get("locale") === "th"
      ? "th"
      : "en";
  const [floorNumber, setFloor] = useState(2);
  const [dark, setDark] = useState(true);
  const { building, floors, layouts } = useMemo(() => {
    const fixture = new URLSearchParams(window.location.search).get("fixture");
    const demo = floorMapDemo(false, false),
      plan = fixture === "fg1" ? fg1ApprovedPlan() : pdApprovedPlan();
    const empty =
      new URLSearchParams(window.location.search).get("fixture") === "empty";
    const pd = {
      ...demo,
      widthMm: plan.widthMm,
      depthMm: plan.depthMm,
      baseWidthMm: plan.widthMm,
      baseDepthMm: plan.depthMm,
      buildingCode: fixture === "fg1" ? "FG1" : "DEMO-PD",
      floorNumber: 2,
      zones: plan.cells.map((cell, index) => ({
        ...demo.zones[3]!,
        ...cell,
        zoneId: cell.code,
        locationId: cell.code,
        label: cell.code,
        positions: [],
        placements:
          !empty && [7, 12].includes(index)
            ? [
                {
                  ...demo.zones[0]!.placements[0]!,
                  placementId: `demo-${index}`,
                  handlingUnitId: `demo-${index}`,
                  lpn: `DEMO-P-${index}`,
                  status:
                    index === 7 ? ("STORED" as const) : ("RESERVED" as const),
                  widthMm: 1000,
                  depthMm: 1000,
                  xMm: 0,
                  yMm: 0,
                },
              ]
            : [],
        maxStackHeightMm: 3300,
        qrValue: `DEMO:LOCATION:${cell.code}`,
      })),
      blocks: plan.blocks,
    };
    const reference = fixture === "f1-f2" || fixture === "portrait";
    const sourceLayouts: FloorMapProps[] =
      reference && __STORAGE_REFERENCE_LAYOUTS__
        ? __STORAGE_REFERENCE_LAYOUTS__
        : [demo, pd];
    // Stress Fit with a tall footprint while retaining the same scene contents.
    const layouts =
      fixture === "portrait"
        ? sourceLayouts.map((layout) => ({ ...layout, depthMm: 120000 }))
        : sourceLayouts;
    const floors: StorageFloorRow[] = layouts.map((layout, index) => ({
      floorId: `demo-floor-${index + 1}`,
      floorNumber: index + 1,
      widthMm: layout.widthMm,
      depthMm: layout.depthMm,
      heightMm: layout.heightMm,
      grossAreaSqMm: layout.widthMm * layout.depthMm,
      reservedAreaSqMm: 0,
      usableAreaSqMm: layout.widthMm * layout.depthMm,
      version: 1,
      storageZones: layout.zones,
      reservedBlocks: layout.blocks.map((block, index) => ({
        ...block,
        blockId: `demo-block-${index}`,
      })),
    }));
    const building = {
      buildingId: "demo",
      warehouseId: "demo",
      code: layouts[1]!.buildingCode ?? "DEMO-PD",
      name:
        reference && __STORAGE_REFERENCE_LAYOUTS__
          ? "อาคาร F1 + F2"
          : "Storage Planner demo",
      widthMm: pd.widthMm,
      depthMm: pd.depthMm,
      defaultFloorHeightMm: pd.heightMm,
      floorCount: 2,
      totalHeightMm: pd.heightMm * 2,
      grossAreaSqMm: 0,
      reservedAreaSqMm: 0,
      usableAreaSqMm: 0,
      status: "DRAFT" as const,
      version: 1,
    };
    return { building, floors, layouts };
  }, []);
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={messagesFor(locale)}
      timeZone="Asia/Bangkok"
    >
      <EnvironmentProvider>
        <main className="mx-auto max-w-[1920px] p-3 sm:p-6">
          <header className="mb-3 flex items-center justify-between gap-3">
            <div>
              <p
                style={{ color: dark ? "#cbd5e1" : "#475569" }}
                className="text-xs"
              >
                Buildings & spots / {building.code}
              </p>
              <h1 className="mt-1 text-xl font-semibold sm:text-2xl">
                {building.name}
              </h1>
              <p
                style={{ color: dark ? "#cbd5e1" : "#475569" }}
                className="mt-1 text-xs"
              >
                {__STORAGE_REFERENCE_LAYOUTS__ && building.code === "F1-F2-SB"
                  ? "Isolated preview · F1/F2 geometry · no inventory"
                  : `Demo data · ${building.code} / Floor ${floorNumber}`}
              </p>
            </div>
            <button
              className="min-h-11 rounded-lg border border-border px-3 text-sm"
              onClick={() => {
                document.documentElement.className = dark ? "light" : "dark";
                setDark(!dark);
              }}
            >
              Light / dark
            </button>
          </header>
          {new URLSearchParams(window.location.search).get("labels") ===
            "1" && (
            <PrintFloorLabels
              floorNumber={floorNumber}
              zones={floors[floorNumber - 1]!.storageZones}
            />
          )}
          {new URLSearchParams(window.location.search).get("scenarios") ===
          "1" ? (
            <PracticeScenarios
              code={layouts[1]!.zones[7]?.code ?? layouts[1]!.zones[0]!.code}
              otherFloor={1}
            />
          ) : null}
          <Profiler
            id="workspace"
            onRender={(_id, phase, actualDuration) =>
              window.__storageWorkspaceProfile.push({ phase, actualDuration })
            }
          >
            <FloorMap
              key={floorNumber}
              {...layouts[floorNumber - 1]!}
              previewOnly
              floorSelector={
                <WorkspaceFloorSelector
                  building={building}
                  floors={floors}
                  selectedFloorNumber={floorNumber}
                  onSelect={setFloor}
                  editAction={null}
                />
              }
            />
          </Profiler>
        </main>
      </EnvironmentProvider>
    </NextIntlClientProvider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
