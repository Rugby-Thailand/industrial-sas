import userEvent from "@testing-library/user-event";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { StrictMode, type ComponentProps, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";

const mocks = vi.hoisted(() => ({
  mutations: new Map<string, ReturnType<typeof vi.fn>>(),
  queries: new Map<string, unknown>(),
  permissions: [
    "masterData.storageLayout.manage",
    "masterData.storageLayout.activate",
  ] as string[],
  permissionsReady: true,
  replace: vi.fn(),
}));
const mutationFor = (name: string) => {
  let fn = mocks.mutations.get(name);
  if (!fn) {
    fn = vi.fn().mockResolvedValue({
      ok: true,
      value: { written: true, documentId: "doc", replayed: false },
    });
    mocks.mutations.set(name, fn);
  }
  return fn;
};
vi.mock("convex/react", () => ({
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    mutationFor(getFunctionName(ref)),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : mocks.queries.get(getFunctionName(ref)),
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ userId: "user-a", orgId: "org-a" }),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceModule>()),
  useWorkspace: () => ({
    permissionsReady: mocks.permissionsReady,
    navigationPermissions: mocks.permissions,
    warehouses: [{ id: "warehouse-a", code: "TG", name: "TG-OPT" }],
  }),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (warehouseId: string) => ReactNode }) =>
    children("warehouse-a"),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({
    push: vi.fn(),
    back: () => window.history.back(),
    replace: mocks.replace,
  }),
}));

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { messagesFor } from "@/i18n/messages";
import { DraftGuardProvider } from "@/components/providers/DraftGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { updateBrowserQuery } from "@/lib/browser/history";
import type {
  StorageBuildingRow,
  StorageFloorRow,
  StorageZoneRow,
} from "@/lib/convex/storageLayoutApi";
import {
  BuildingModelWorkspace,
  BuildingSettingsDialog,
  NewStorageBuildingForm,
  StorageFloorEditor,
  StorageZonesPanel,
} from "./StorageLayoutScreens";
import { StoragePositionsDialog } from "./StoragePositionsDialog";
import { NamedLocationCatalogue } from "./NamedLocationCatalogue";
import { LayoutHelpDialog } from "./LayoutTaskBar";

const ORIGIN = "/en/master-data/storage-layouts?search=pd#catalogue";
const BUILDING_URL =
  "/en/master-data/storage-layouts/pd?floor=1&view=storage&kept=yes#map";
let stop: (() => void) | undefined;
beforeEach(() => {
  mocks.mutations.clear();
  mocks.queries.clear();
  mocks.permissions = [
    "masterData.storageLayout.manage",
    "masterData.storageLayout.activate",
  ];
  mocks.permissionsReady = true;
  mocks.replace.mockReset();
  window.history.replaceState({ appNavigationIndex: 0 }, "", ORIGIN);
  stop = trackAppHistory();
  window.history.pushState({}, "", BUILDING_URL);
});
afterEach(() => {
  cleanup();
  stop?.();
  stop = undefined;
});

const href = () =>
  window.location.pathname + window.location.search + window.location.hash;
const params = () => new URLSearchParams(window.location.search);
async function nativeBack() {
  await act(async () => {
    window.history.back();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
}
async function nativeForward() {
  await act(async () => {
    window.history.forward();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
}
const guarded = (ui: ReactNode) =>
  renderWithIntl(<DraftGuardProvider>{ui}</DraftGuardProvider>, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
const prompt = () =>
  screen.findByRole("dialog", { name: "Save changes before leaving?" });
const discardPrompt = () =>
  screen.findByRole("dialog", { name: "Discard changes?" });

const building: StorageBuildingRow = {
  buildingId: "pd",
  warehouseId: "warehouse-a",
  code: "PD",
  name: "PD",
  widthMm: 20_000,
  depthMm: 11_960,
  defaultFloorHeightMm: 4_000,
  floorCount: 1,
  totalHeightMm: 4_000,
  grossAreaSqMm: 1,
  reservedAreaSqMm: 0,
  usableAreaSqMm: 1,
  status: "DRAFT",
  version: 5,
};
function zone(overrides: Partial<StorageZoneRow> = {}): StorageZoneRow {
  return {
    zoneId: "zone-a",
    locationId: "location-a",
    code: "PD-F01-Z01",
    label: "Rack A",
    qrValue: "ISAS:LOCATION:1:location-a",
    revision: "1:1",
    mode: "SIMPLE",
    xMm: 0,
    yMm: 0,
    widthMm: 4_000,
    depthMm: 2_000,
    maxStackHeightMm: 3_000,
    positions: [],
    placements: [],
    ...overrides,
  };
}
const held = {
  placementId: "held",
  handlingUnitId: "held-pallet",
  lpn: "P-005",
  levelIndex: 1,
  widthMm: 1_000,
  depthMm: 1_000,
  heightMm: 1_400,
  orientation: "DEFAULT" as const,
  placedAt: 1,
  xMm: 0,
  yMm: 0,
  zMm: 0,
  status: "STORED" as const,
};
function floor(overrides: Partial<StorageFloorRow> = {}): StorageFloorRow {
  return {
    floorId: "f1",
    floorNumber: 1,
    grossAreaSqMm: 1,
    reservedAreaSqMm: 0,
    usableAreaSqMm: 1,
    version: 3,
    storageZones: [],
    reservedBlocks: [],
    ...overrides,
  };
}
const workspace = (
  floors: readonly StorageFloorRow[] = [floor()],
  row: StorageBuildingRow = building,
) => <BuildingModelWorkspace building={row} floors={floors} />;
async function openFloorDimensions() {
  fireEvent.click(
    await screen.findByRole("button", { name: /Floor dimensions/ }),
  );
  return screen.getByRole("spinbutton", { name: "Width (m)" });
}

describe("model-origin floor editor", () => {
  const modelUrl = BUILDING_URL.replace("view=storage", "view=building");
  const modelRows = () => [floor(), floor({ floorId: "f2", floorNumber: 2 })];
  const mountModel = () => {
    window.history.replaceState(window.history.state, "", modelUrl);
    return guarded(workspace(modelRows()));
  };
  const expectExactUrl = (url: string) =>
    waitFor(() =>
      expect(window.location.href).toBe(
        new URL(url, window.location.origin).href,
      ),
    );
  it.each([
    ["en", "{Enter}"],
    ["en", " "],
    ["th", "{Enter}"],
    ["th", " "],
  ] as const)(
    "reveals the actual floor editor from the model with %s %s and restores its exact model origin",
    async (locale, key) => {
      const modelUrl = `/${locale}/master-data/storage-layouts/pd?floor=1&view=building&kept=yes#map`;
      window.history.replaceState(window.history.state, "", modelUrl);
      const rows = [floor(), floor({ floorId: "f2", floorNumber: 2 })];
      const t = messagesFor(locale).StorageLayouts;
      renderWithIntl(
        <DraftGuardProvider>{workspace(rows)}</DraftGuardProvider>,
        { locale, workspace: false, preserveProviders: true },
      );
      expect(
        screen.getByRole("button", { name: t.buildingModelView }),
      ).toHaveAttribute("aria-pressed", "true");
      expect(screen.queryByTestId("floor-dimensions-toggle")).toBeNull();
      const edit = screen.getByRole("button", {
        name: t.editFloor.replace("{floor}", "1"),
      });
      edit.focus();
      await userEvent.setup().keyboard(key);
      await waitFor(() => expect(params().get("editing")).toBe("1"));
      // The workflow URL alone is insufficient: its real editor must render.
      expect(screen.getByTestId("floor-dimensions-toggle")).toBeVisible();
      expect(
        screen.getByRole("button", { name: t.storageFloorView }),
      ).toHaveAttribute("aria-pressed", "true");
      expect(params().get("view")).toBe("building");
      await nativeBack();
      await waitFor(() =>
        expect(window.location.href).toBe(
          new URL(modelUrl, window.location.origin).href,
        ),
      );
      expect(screen.queryByTestId("floor-dimensions-toggle")).toBeNull();
      expect(
        screen.getByRole("button", { name: t.buildingModelView }),
      ).toHaveAttribute("aria-pressed", "true");
      await nativeBack();
      await waitFor(() =>
        expect(window.location.href).toBe(
          new URL(ORIGIN, window.location.origin).href,
        ),
      );
    },
  );

  it.each(["Find and view", "Back"])(
    "consumes the clean model-origin editor through %s before the next actual-origin Back",
    async (action) => {
      mountModel();
      fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
      expect(screen.getByTestId("floor-dimensions-toggle")).toBeVisible();
      fireEvent.click(screen.getAllByRole("button", { name: action })[0]!);
      await expectExactUrl(modelUrl);
      expect(screen.queryByTestId("floor-dimensions-toggle")).toBeNull();
      expect(
        screen.getByRole("button", { name: "Building model" }),
      ).toHaveAttribute("aria-pressed", "true");
      await nativeBack();
      await expectExactUrl(ORIGIN);
    },
  );

  it("cancels a dirty model-origin editor through Keep editing then Discard before the exact next Back", async () => {
    mountModel();
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    const width = await openFloorDimensions();
    fireEvent.change(width, { target: { value: "19.995" } });
    const editingUrl = window.location.href;
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      within(await prompt()).getByRole("button", { name: "Keep editing" }),
    );
    expect(window.location.href).toBe(editingUrl);
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      within(await prompt()).getByRole("button", { name: "Discard changes" }),
    );
    await expectExactUrl(modelUrl);
    expect(screen.queryByTestId("floor-dimensions-toggle")).toBeNull();
    await nativeBack();
    await expectExactUrl(ORIGIN);
  });

  it("keeps the dirty model-origin floor draft, then discards only its owned editor before the next Back", async () => {
    mountModel();
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    const width = await openFloorDimensions();
    fireEvent.change(width, { target: { value: "19.995" } });
    const editingUrl = window.location.href;
    await nativeBack();
    fireEvent.click(
      within(await prompt()).getByRole("button", { name: "Keep editing" }),
    );
    expect(window.location.href).toBe(editingUrl);
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
    expect(params().get("view")).toBe("building");
    await nativeBack();
    fireEvent.click(
      within(await prompt()).getByRole("button", { name: "Discard changes" }),
    );
    await expectExactUrl(modelUrl);
    expect(screen.queryByTestId("floor-dimensions-toggle")).toBeNull();
    await nativeBack();
    await expectExactUrl(ORIGIN);
  });

  it("protects pending model-origin floor work and restores the model only after refusal settles and discard", async () => {
    let finish!: (result: unknown) => void;
    const save = mutationFor("storageLayouts/writes:saveStorageFloor");
    save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    mountModel();
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    const width = await openFloorDimensions();
    fireEvent.change(width, { target: { value: "19.995" } });
    fireEvent.click(screen.getByRole("button", { name: "Save floor" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const editingUrl = window.location.href;
    await nativeBack();
    expect(window.location.href).toBe(editingUrl);
    fireEvent.click(screen.getByRole("button", { name: "Find and view" }));
    expect(window.location.href).toBe(editingUrl);
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () =>
      finish({
        ok: true,
        value: { written: false, error: { code: "VERSION_CONFLICT" } },
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save floor" })).toBeEnabled(),
    );
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
    await nativeBack();
    fireEvent.click(
      within(await prompt()).getByRole("button", { name: "Discard changes" }),
    );
    await expectExactUrl(modelUrl);
    await nativeBack();
    await expectExactUrl(ORIGIN);
  });

  it("restores the model-origin editor through owned remount and Forward without adding a dead Back entry", async () => {
    let mounted = mountModel();
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    const editingUrl = window.location.href;
    mounted.unmount();
    mounted = guarded(workspace(modelRows()));
    expect(screen.getByTestId("floor-dimensions-toggle")).toBeVisible();
    await nativeBack();
    await expectExactUrl(modelUrl);
    await nativeForward();
    await expectExactUrl(editingUrl);
    expect(screen.getByTestId("floor-dimensions-toggle")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Find and view" }));
    await expectExactUrl(modelUrl);
    await nativeBack();
    await expectExactUrl(ORIGIN);
    mounted.unmount();
  });

  it("closes a direct model-preference editing link to the same model before the actual origin", async () => {
    window.history.replaceState(
      window.history.state,
      "",
      modelUrl.replace("#map", "&editing=1#map"),
    );
    guarded(workspace(modelRows()));
    expect(screen.getByTestId("floor-dimensions-toggle")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Find and view" }));
    await expectExactUrl(modelUrl);
    expect(screen.queryByTestId("floor-dimensions-toggle")).toBeNull();
    await nativeBack();
    await expectExactUrl(ORIGIN);
  });

  it("preserves the requested model view on a floor-only selection through the active editor completion owner", async () => {
    mountModel();
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    expect(screen.getByTestId("floor-dimensions-toggle")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", {
        name: messagesFor("en").StorageLayouts.floorSelector,
      }),
    );
    const selector = await screen.findByRole("navigation", {
      name: messagesFor("en").StorageLayouts.floorSelector,
    });
    fireEvent.click(within(selector).getByRole("button", { name: "Floor 2" }));
    await expectExactUrl(modelUrl.replace("floor=1", "floor=2"));
    expect(screen.queryByTestId("floor-dimensions-toggle")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Building model" }),
    ).toHaveAttribute("aria-pressed", "true");
    await nativeBack();
    await expectExactUrl(ORIGIN);
  });

  it.each([
    ["storage", "Storage map"],
    ["building", "Building model"],
  ])(
    "keeps an explicit %s view selection explicit when completing the model-origin editor",
    async (view, name) => {
      mountModel();
      fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
      expect(screen.getByTestId("floor-dimensions-toggle")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name }));
      await expectExactUrl(modelUrl.replace("view=building", `view=${view}`));
      expect(screen.queryByTestId("floor-dimensions-toggle")).toBeNull();
      await nativeBack();
      await expectExactUrl(ORIGIN);
    },
  );

  it("waits for permission readiness before revealing a directly linked model-origin editor", async () => {
    mocks.permissionsReady = false;
    window.history.replaceState(
      window.history.state,
      "",
      modelUrl.replace("#map", "&editing=1#map"),
    );
    const mounted = guarded(workspace(modelRows()));
    expect(screen.queryByTestId("floor-dimensions-toggle")).toBeNull();
    expect(params().get("editing")).toBe("1");
    mocks.permissionsReady = true;
    mounted.rerender(
      <DraftGuardProvider>{workspace(modelRows())}</DraftGuardProvider>,
    );
    expect(screen.getByTestId("floor-dimensions-toggle")).toBeVisible();
    expect(params().get("view")).toBe("building");
    fireEvent.click(screen.getByRole("button", { name: "Find and view" }));
    await expectExactUrl(modelUrl);
    await nativeBack();
    await expectExactUrl(ORIGIN);
  });

  it.each(["denied", "ARCHIVED"])(
    "never reveals the model-origin editor for %s access",
    async (access) => {
      if (access === "denied") mocks.permissions = [];
      window.history.replaceState(
        window.history.state,
        "",
        modelUrl.replace("#map", "&editing=1#map"),
      );
      guarded(
        workspace(
          modelRows(),
          access === "ARCHIVED"
            ? { ...building, status: "ARCHIVED" }
            : building,
        ),
      );
      expect(screen.queryByTestId("floor-dimensions-toggle")).toBeNull();
      expect(screen.queryByRole("button", { name: "Edit floor 1" })).toBeNull();
      await expectExactUrl(modelUrl);
      expect(
        screen.getByRole("button", { name: "Building model" }),
      ).toHaveAttribute("aria-pressed", "true");
      await nativeBack();
      await expectExactUrl(ORIGIN);
    },
  );
});

describe("building model floor summary navigation", () => {
  it("keeps pending floor work ahead of model summary access until the original save settles", async () => {
    let finish!: (result: unknown) => void;
    const save = mutationFor("storageLayouts/writes:saveStorageFloor");
    save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    guarded(workspace([floor(), floor({ floorId: "f2", floorNumber: 2 })]));
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    const width = await openFloorDimensions();
    fireEvent.change(width, { target: { value: "19.995" } });
    fireEvent.click(screen.getByRole("button", { name: "Save floor" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const pendingUrl = href();
    fireEvent.click(screen.getByRole("button", { name: "Building model" }));
    // The active step's blocked completion refuses the transition before a
    // consent dialog: pending work cannot be discarded through model access.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(href()).toBe(pendingUrl);
    expect(
      screen.queryByRole("button", { name: "Open floor 2 on the map" }),
    ).toBeNull();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(pendingUrl));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () =>
      finish({
        ok: true,
        value: { written: false, error: { code: "VERSION_CONFLICT" } },
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save floor" })).toBeEnabled(),
    );
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
    fireEvent.click(screen.getByRole("button", { name: "Building model" }));
    fireEvent.click(
      within(await prompt()).getByRole("button", { name: "Discard changes" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Open floor 2 on the map" }),
    );
    await waitFor(() =>
      expect(href()).toBe(BUILDING_URL.replace("floor=1", "floor=2")),
    );
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it.each([
    ["en", "{Enter}"],
    ["en", " "],
    ["th", "{Enter}"],
    ["th", " "],
  ] as const)(
    "opens the exact summary floor with %s %s and preserves origin, Forward and remount",
    async (locale, key) => {
      const modelUrl = `/${locale}/master-data/storage-layouts/pd?floor=1&view=building&kept=yes#map`;
      window.history.replaceState(window.history.state, "", modelUrl);
      const rows = [floor(), floor({ floorId: "f2", floorNumber: 2 })];
      const mount = () =>
        renderWithIntl(
          <DraftGuardProvider>{workspace(rows)}</DraftGuardProvider>,
          {
            locale,
            workspace: false,
            preserveProviders: true,
          },
        );
      let view = mount();
      const name =
        locale === "en" ? "Open floor 2 on the map" : "เปิดชั้น 2 ในแผนผัง";
      const button = screen.getByRole("button", { name });
      expect(button).toHaveAttribute("type", "button");
      button.focus();
      await userEvent.setup().keyboard(key);
      const target = modelUrl.replace(
        "floor=1&view=building",
        "floor=2&view=storage",
      );
      await waitFor(() => expect(href()).toBe(target));
      expect(screen.queryByRole("button", { name })).toBeNull();
      view.unmount();
      view = mount();
      expect(href()).toBe(target);
      expect(
        screen.getByRole("button", {
          name: messagesFor(locale).StorageLayouts.storageFloorView,
        }),
      ).toHaveAttribute("aria-pressed", "true");
      await nativeBack();
      // beforeEach's actual preceding entry is English; locale is retained by the
      // target, while Back restores the real origin instead of inventing one.
      await waitFor(() => expect(href()).toBe(ORIGIN));
      await nativeForward();
      await waitFor(() => expect(href()).toBe(target));
      expect(
        screen.getByRole("button", {
          name: messagesFor(locale).StorageLayouts.storageFloorView,
        }),
      ).toHaveAttribute("aria-pressed", "true");
      view.unmount();
    },
  );

  it("keeps a dirty floor before model access, then discards through its owner and opens the chosen summary floor", async () => {
    guarded(workspace([floor(), floor({ floorId: "f2", floorNumber: 2 })]));
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    const width = await openFloorDimensions();
    fireEvent.change(width, { target: { value: "19.995" } });
    fireEvent.click(screen.getByRole("button", { name: "Building model" }));
    fireEvent.click(
      within(await prompt()).getByRole("button", { name: "Keep editing" }),
    );
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
    expect(
      screen.queryByRole("button", { name: "Open floor 2 on the map" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Building model" }));
    fireEvent.click(
      within(await prompt()).getByRole("button", { name: "Discard changes" }),
    );
    await waitFor(() => expect(params().get("editing")).toBeNull());
    const open = await screen.findByRole("button", {
      name: "Open floor 2 on the map",
    });
    open.focus();
    await userEvent.setup().keyboard("{Enter}");
    await waitFor(() =>
      expect(href()).toBe(BUILDING_URL.replace("floor=1", "floor=2")),
    );
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });
});

describe("floor controls shortcut", () => {
  it.each([
    ["en", false, "{Enter}"],
    ["th", true, " "],
  ] as const)(
    "scrolls and focuses existing floor controls without toggling or consuming dirty history (%s, reduced=%s, key=%s)",
    async (locale, reduced, key) => {
      const originalMedia = window.matchMedia;
      const media = vi
        .spyOn(window, "matchMedia")
        .mockImplementation((query) => ({
          ...originalMedia(query),
          matches:
            query === "(prefers-reduced-motion: reduce)"
              ? reduced
              : originalMedia(query).matches,
        }));
      const scroll = vi
        .spyOn(Element.prototype, "scrollIntoView")
        .mockImplementation(() => {});
      try {
        const text = messagesFor(locale).StorageLayouts;
        renderWithIntl(<DraftGuardProvider>{workspace()}</DraftGuardProvider>, {
          locale,
          workspace: false,
          preserveProviders: true,
        });
        expect(
          screen.queryByRole("button", { name: text.floorControls }),
        ).toBeNull();
        fireEvent.click(
          screen.getByRole("button", {
            name: text.editFloor.replace("{floor}", "1"),
          }),
        );
        const toggle = screen.getByTestId("floor-dimensions-toggle");
        expect(toggle).toHaveAttribute("aria-expanded", "false");
        const shortcut = screen.getByRole("button", {
          name: text.floorControls,
        });
        const editingUrl = href(),
          historyLength = window.history.length;
        shortcut.focus();
        await userEvent.setup().keyboard(key);
        expect(toggle).toHaveFocus();
        expect(toggle).toHaveAttribute("aria-expanded", "false");
        expect(scroll).toHaveBeenLastCalledWith({
          block: "start",
          behavior: reduced ? "instant" : "smooth",
        });
        expect(href()).toBe(editingUrl);
        expect(window.history.length).toBe(historyLength);
        fireEvent.click(toggle);
        const width = screen.getByRole("spinbutton", { name: text.width });
        fireEvent.change(width, { target: { value: "19.995" } });
        fireEvent.click(toggle);
        shortcut.focus();
        await userEvent.setup().keyboard(key);
        expect(toggle).toHaveFocus();
        expect(toggle).toHaveAttribute("aria-expanded", "false");
        await nativeBack();
        let guard = await screen.findByRole("dialog");
        fireEvent.click(
          within(guard).getByRole("button", {
            name: locale === "th" ? "แก้ไขต่อ" : "Keep editing",
          }),
        );
        fireEvent.click(toggle);
        expect(
          screen.getByRole("spinbutton", { name: text.width }),
        ).toHaveValue(19.995);
        expect(href()).toBe(editingUrl);
        await nativeBack();
        guard = await screen.findByRole("dialog");
        fireEvent.click(
          within(guard).getByRole("button", {
            name: locale === "th" ? "ละทิ้งการเปลี่ยนแปลง" : "Discard changes",
          }),
        );
        await waitFor(() => expect(params().get("editing")).toBeNull());
        await nativeBack();
        await waitFor(() => expect(href()).toBe(ORIGIN));
      } finally {
        media.mockRestore();
        scroll.mockRestore();
      }
    },
  );
});

describe("floor editor workflow step", () => {
  it("native Back closes the floor editor before leaving the building, keeping floor, query and hash", async () => {
    guarded(workspace());
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    expect(
      screen.getByRole("button", { name: "Edit floor 1" }),
    ).toHaveAttribute("aria-pressed", "true");
    await nativeBack();
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
    expect(
      screen.getByRole("button", { name: "Find and view" }),
    ).toHaveAttribute("aria-pressed", "true");
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("Find and view consumes the editor entry so the next Back leaves the building", async () => {
    guarded(workspace());
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    fireEvent.click(screen.getByRole("button", { name: "Find and view" }));
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
    expect(window.history.state.appNavigationIndex).toBe(1);
    await nativeBack();
    expect(href()).toBe(ORIGIN);
  });

  it("header Back closes the floor offset editor, then the floor editor, then leaves the building", async () => {
    guarded(workspace());
    const headerBack = () =>
      fireEvent.click(screen.getAllByRole("button", { name: "Back" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    fireEvent.click(screen.getByRole("button", { name: "Edit floor offset" }));
    await waitFor(() => expect(params().get("floorOffset")).toBe("1"));
    headerBack();
    await waitFor(() => expect(params().get("floorOffset")).toBeNull());
    expect(params().get("editing")).toBe("1");
    headerBack();
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
    headerBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("retains nudged floor offsets after offset Close and guards the dirty floor on the next Back", async () => {
    guarded(
      workspace([
        floor({
          widthMm: 17_500,
          depthMm: 9_460,
          offsetXMm: 1_000,
          offsetYMm: 1_000,
        }),
      ]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    fireEvent.click(screen.getByRole("button", { name: "Edit floor offset" }));
    await waitFor(() => expect(params().get("floorOffset")).toBe("1"));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Move floor along X in the positive direction by 1 m",
      }),
    );
    expect(screen.getByText("X 2 m · Y 1 m")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Back to location map" }),
    );
    await waitFor(() => expect(params().get("floorOffset")).toBeNull());
    expect(params().get("editing")).toBe("1");
    await nativeBack();
    fireEvent.click(
      within(await prompt()).getByRole("button", { name: "Keep editing" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit floor offset" }));
    expect(screen.getByText("X 2 m · Y 1 m")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Move floor along X in the positive direction by 1 m",
      }),
    );
    expect(screen.getByText("X 2.5 m · Y 1 m")).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Move floor along X in the positive direction by 1 m",
      }),
    ).toBeDisabled();
  });

  it("disables caller floor nudges during the pending save and protects offset Back", async () => {
    let finish!: (result: unknown) => void;
    const save = mutationFor("storageLayouts/writes:saveStorageFloor");
    save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    guarded(
      workspace([
        floor({
          widthMm: 17_500,
          depthMm: 9_460,
          offsetXMm: 1_000,
          offsetYMm: 1_000,
        }),
      ]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    fireEvent.click(screen.getByRole("button", { name: "Edit floor offset" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Move floor along X in the positive direction by 1 m",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save floor" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        floor: expect.objectContaining({ offsetXMm: 2_000, offsetYMm: 1_000 }),
      }),
    );
    for (const button of screen.getAllByRole("button", {
      name: /Move floor along/,
    }))
      expect(button).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("button", { name: "Drag floor 1" }), {
      key: "ArrowLeft",
    });
    expect(screen.getByText("X 2 m · Y 1 m")).toBeVisible();
    await nativeBack();
    expect(params().get("floorOffset")).toBe("1");
    expect(params().get("editing")).toBe("1");
    await act(async () =>
      finish({
        ok: true,
        value: { written: false, error: { code: "VERSION_CONFLICT" } },
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Move floor along X in the negative direction by 1 m",
        }),
      ).toBeEnabled(),
    );
    expect(screen.getByText("X 2 m · Y 1 m")).toBeVisible();
  });

  it("clean native Forward reopens the floor editor without a duplicate entry", async () => {
    guarded(workspace());
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    const length = window.history.length;
    await nativeBack();
    await waitFor(() => expect(params().get("editing")).toBeNull());
    await nativeForward();
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    expect(
      screen.getByRole("button", { name: "Edit floor 1" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(window.history.length).toBe(length);
  });

  it("a direct editing link closes to the same building view instead of leaving", async () => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/th/master-data/storage-layouts/pd?floor=1&editing=1&kept=yes#map",
    );
    guarded(workspace());
    expect(
      screen.getByRole("button", { name: "Edit floor 1" }),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Find and view" }));
    await waitFor(() =>
      expect(href()).toBe(
        "/th/master-data/storage-layouts/pd?floor=1&kept=yes#map",
      ),
    );
    expect(window.history.state.appNavigationIndex).toBe(0);
  });

  it("native Back from a dirty floor editor asks first and Keep editing retains the draft", async () => {
    guarded(workspace());
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    const width = await openFloorDimensions();
    fireEvent.change(width, { target: { value: "19.995" } });
    await nativeBack();
    await prompt();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
  });

  it("saved floor overrides collapse and expand in place with every value retained", async () => {
    guarded(
      workspace([floor({ widthMm: 19_995, depthMm: 10_500, heightMm: 3_600 })]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    const origin = href(),
      length = window.history.length;
    const disclosure = screen.getByRole("button", { name: "Floor dimensions" });
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("spinbutton", { name: "Width (m)" })).toBeNull();
    fireEvent.click(disclosure);
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
    expect(screen.getByRole("spinbutton", { name: "Depth (m)" })).toHaveValue(
      10.5,
    );
    expect(
      screen.getByRole("spinbutton", { name: "Floor height (m)" }),
    ).toHaveValue(3.6);
    expect(href()).toBe(origin);
    expect(window.history.length).toBe(length);
    await nativeBack();
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("inherited floor dimensions open, retain typed overrides through collapse, and remain dirty for Back", async () => {
    guarded(workspace());
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    const length = window.history.length;
    const disclosure = screen.getByRole("button", { name: /Floor dimensions/ });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(disclosure);
    const width = screen.getByRole("spinbutton", { name: "Width (m)" });
    expect(width).toHaveValue(null);
    expect(width).toHaveAttribute("placeholder", "Uses building default");
    expect(window.history.length).toBe(length);
    fireEvent.change(width, { target: { value: "19.995" } });
    // The dirty guard may add its protection entry; disclosure toggles must not.
    const dirtyLength = window.history.length;
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(disclosure);
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
    expect(screen.getByRole("spinbutton", { name: "Depth (m)" })).toHaveValue(
      null,
    );
    expect(
      screen.getByRole("spinbutton", { name: "Floor height (m)" }),
    ).toHaveValue(null);
    expect(window.history.length).toBe(dirtyLength);
    await nativeBack();
    await prompt();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
    expect(params().get("kept")).toBe("yes");
    expect(window.location.hash).toBe("#map");
  });

  it("remount with an owned editor entry restores the editor and Back still consumes it", async () => {
    const first = guarded(workspace());
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    first.unmount();
    guarded(workspace());
    expect(
      screen.getByRole("button", { name: "Edit floor 1" }),
    ).toHaveAttribute("aria-pressed", "true");
    await nativeBack();
    expect(href()).toBe(BUILDING_URL);
  });
});

describe("floor draft nested steps", () => {
  const occupied = () => [
    floor({ storageZones: [zone({ placements: [held] })] }),
  ];

  it("native Back returns floor impact review to the dirty floor editor without discarding dimensions", async () => {
    guarded(workspace(occupied()));
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    fireEvent.change(await openFloorDimensions(), {
      target: { value: "19.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review impact" }));
    await screen.findByTestId("layout-blocked-impact");
    expect(params().get("floorImpact")).toBe("1");
    await nativeBack();
    await waitFor(() =>
      expect(screen.queryByTestId("layout-blocked-impact")).toBeNull(),
    );
    expect(
      screen.queryByRole("dialog", { name: /Save changes before leaving/ }),
    ).toBeNull();
    expect(params().get("editing")).toBe("1");
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.5,
    );
    expect(
      mutationFor("storageLayouts/writes:saveStorageFloor"),
    ).not.toHaveBeenCalled();
  });

  it("Cancel from the impact review consumes both steps before closing the editor", async () => {
    guarded(workspace(occupied()));
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    fireEvent.change(await openFloorDimensions(), {
      target: { value: "19.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review impact" }));
    await screen.findByTestId("layout-blocked-impact");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await prompt();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
    await nativeBack();
    expect(href()).toBe(ORIGIN);
  });

  it("native Back closes the floor offset editor and returns to the map in the same editor", async () => {
    guarded(workspace());
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    fireEvent.click(screen.getByRole("button", { name: "Edit floor offset" }));
    await screen.findByRole("group", { name: "3D floor volume" });
    expect(params().get("floorOffset")).toBe("1");
    await nativeBack();
    await waitFor(() =>
      expect(
        screen.queryByRole("group", { name: "3D floor volume" }),
      ).toBeNull(),
    );
    expect(params().get("editing")).toBe("1");
    expect(
      screen.getByRole("button", { name: "Edit floor offset" }),
    ).toBeVisible();
  });

  it("keeps an unsaved floor draft when a newer saved version arrives and offers an explicit reload", async () => {
    const view = guarded(workspace());
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    fireEvent.change(await openFloorDimensions(), {
      target: { value: "19.995" },
    });
    view.rerender(
      <DraftGuardProvider>
        {workspace([floor({ version: 4, widthMm: 18_000 })], {
          ...building,
          version: 6,
        })}
      </DraftGuardProvider>,
    );
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
    const conflict = screen.getByTestId("floor-version-conflict");
    expect(conflict).toHaveTextContent("Your draft is kept");
    fireEvent.click(
      within(conflict).getByRole("button", {
        name: "Load latest floor (discard my draft)",
      }),
    );
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      18,
    );
    expect(screen.queryByTestId("floor-version-conflict")).toBeNull();
  });

  it("the standalone floor editor keeps its draft across a realtime version update", async () => {
    const layout = (version: number) => ({
      ok: true,
      value: {
        found: true,
        building: { ...building, version: version + 2 },
        floors: [floor({ version })],
      },
    });
    mocks.queries.set(
      "storageLayouts/catalogue:getStorageBuildingLayout",
      layout(3),
    );
    mocks.queries.set("storageLayouts/catalogue:getStorageBuildingInventory", {
      ok: true,
      value: { found: true, zones: [] },
    });
    const view = guarded(
      <StorageFloorEditor buildingId="pd" floorNumber={1} />,
    );
    fireEvent.change(await openFloorDimensions(), {
      target: { value: "19.995" },
    });
    mocks.queries.set(
      "storageLayouts/catalogue:getStorageBuildingLayout",
      layout(4),
    );
    view.rerender(
      <DraftGuardProvider>
        <StorageFloorEditor buildingId="pd" floorNumber={1} />
      </DraftGuardProvider>,
    );
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
    expect(screen.getByTestId("floor-version-conflict")).toBeVisible();
  });
});

describe("storage spot editor foregrounds", () => {
  const panel = (zones: StorageZoneRow[]) => (
    <StorageZonesPanel
      warehouseId="warehouse-a"
      buildingId="pd"
      floorNumber={1}
      floorWidthMm={10_000}
      floorDepthMm={10_000}
      floorHeightMm={4_000}
      zones={zones}
    />
  );

  it("native Back returns from zone impact review to the same spot draft with the editor open", async () => {
    guarded(panel([zone({ placements: [held] })]));
    fireEvent.click(screen.getByRole("button", { name: "Edit Rack A" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Edit storage spot",
    });
    fireEvent.change(
      within(dialog).getByRole("spinbutton", { name: "Width (m)" }),
      {
        target: { value: "5" },
      },
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Review impact" }),
    );
    await screen.findByTestId("layout-blocked-impact");
    expect(params().get("zoneImpact")).toBe("1");
    await nativeBack();
    await waitFor(() =>
      expect(screen.queryByTestId("layout-blocked-impact")).toBeNull(),
    );
    expect(
      screen.queryByRole("dialog", { name: "Discard changes?" }),
    ).toBeNull();
    expect(
      screen.getByRole("dialog", { name: "Edit storage spot" }),
    ).toBeVisible();
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      5,
    );
  });

  it("Cancel on a dirty spot editor asks before discarding, then the next Back leaves the building", async () => {
    guarded(panel([zone()]));
    fireEvent.click(screen.getByRole("button", { name: "Edit Rack A" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Edit storage spot",
    });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Unsent name" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await discardPrompt();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(
        "Unsent name",
      ),
    );
    fireEvent.click(
      within(
        screen.getByRole("dialog", { name: "Edit storage spot" }),
      ).getByRole("button", { name: "Cancel" }),
    );
    await discardPrompt();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Edit storage spot" }),
      ).toBeNull(),
    );
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
    await nativeBack();
    expect(href()).toBe(ORIGIN);
  });

  it("a pending spot save keeps its editor through native Back and closes it once the write settles", async () => {
    let finish!: (value: unknown) => void;
    mutationFor("storageLayouts/zones:updateStorageZone").mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    guarded(panel([zone()]));
    fireEvent.click(screen.getByRole("button", { name: "Edit Rack A" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Edit storage spot",
    });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Renamed" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );
    await nativeBack();
    expect(
      screen.getByRole("dialog", { name: "Edit storage spot" }),
    ).toBeVisible();
    const keep = screen.queryByRole("button", { name: "Keep editing" });
    if (keep) fireEvent.click(keep);
    await act(async () =>
      finish({
        ok: true,
        value: { written: true, documentId: "zone-a", replayed: false },
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Edit storage spot" }),
      ).toBeNull(),
    );
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
    expect(
      screen.getByText(
        "Storage spot saved. Its code and QR label are unchanged.",
      ),
    ).toBeVisible();
    await nativeBack();
    expect(href()).toBe(ORIGIN);
  });

  it("retries a thrown spot save with the same request identity and keeps the draft", async () => {
    const update = mutationFor("storageLayouts/zones:updateStorageZone");
    update.mockRejectedValueOnce(new Error("Failed to fetch"));
    guarded(panel([zone()]));
    fireEvent.click(screen.getByRole("button", { name: "Edit Rack A" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Edit storage spot",
    });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Retry me" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );
    const failure = await screen.findByTestId("layout-operation-failure");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(
      "Retry me",
    );
    fireEvent.click(within(failure).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1]![0].requestId).toBe(
      update.mock.calls[0]![0].requestId,
    );
    expect(update.mock.calls[1]![0]).toMatchObject({
      label: "Retry me",
      expectedRevision: "1:1",
    });
  });

  it("native Back cancels a spot archive confirmation and the next Back leaves the building", async () => {
    guarded(panel([zone()]));
    fireEvent.click(
      screen.getByRole("button", { name: "Archive spot · PD-F01-Z01" }),
    );
    await screen.findByRole("dialog", { name: "Archive PD-F01-Z01 · Rack A?" });
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(href()).toBe(BUILDING_URL);
    expect(
      mutationFor("storageLayouts/zones:archiveStorageZone"),
    ).not.toHaveBeenCalled();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });
});

describe("exact position manager steps", () => {
  const exact = {
    positionId: "p1",
    revision: "2:2",
    locationId: "l1",
    code: "PD-F01-Z01-P1",
    label: "P1",
    qrValue: "ISAS:LOCATION:1:l1",
    kind: "FLOOR" as const,
    isDefault: false,
    xMm: 0,
    yMm: 0,
    widthMm: 1_000,
    depthMm: 1_000,
    breadcrumb: "",
    placements: [],
  };
  const grid = zone({ mode: "FLOOR_POSITIONS", positions: [exact] });

  it("native Back returns from editing a position to the manager with the add draft retained", async () => {
    guarded(
      <StoragePositionsDialog
        warehouseId="warehouse-a"
        zone={grid}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("dialog", {
      name: "Exact positions · PD-F01-Z01",
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: "Position marker / code" }),
      {
        target: { value: "P-12" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit PD-F01-Z01-P1" }));
    await waitFor(() => expect(params().get("positionEdit")).toBe("1"));
    expect(screen.getByRole("form", { name: "Save position" })).toBeVisible();
    await nativeBack();
    await waitFor(() =>
      expect(screen.queryByRole("form", { name: "Save position" })).toBeNull(),
    );
    expect(
      screen.getByRole("dialog", { name: "Exact positions · PD-F01-Z01" }),
    ).toBeVisible();
    expect(
      screen.getByRole("textbox", { name: "Position marker / code" }),
    ).toHaveValue("P-12");
  });

  it("a saved position edit consumes its step and keeps the manager open", async () => {
    guarded(
      <StoragePositionsDialog
        warehouseId="warehouse-a"
        zone={grid}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("dialog", {
      name: "Exact positions · PD-F01-Z01",
    });
    const before = window.history.state.appNavigationIndex as number;
    fireEvent.click(screen.getByRole("button", { name: "Edit PD-F01-Z01-P1" }));
    const form = await screen.findByRole("form", { name: "Save position" });
    fireEvent.change(within(form).getByLabelText("Position label"), {
      target: { value: "Marker 1" },
    });
    fireEvent.click(
      within(form).getByRole("button", { name: "Save position" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("form", { name: "Save position" })).toBeNull(),
    );
    await waitFor(() => expect(params().get("positionEdit")).toBeNull());
    expect(window.history.state.appNavigationIndex).toBe(before);
    expect(
      mutationFor("storageLayouts/zones:updateStoragePosition"),
    ).toHaveBeenCalledWith(
      expect.objectContaining({ label: "Marker 1", expectedRevision: "2:2" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Exact positions · PD-F01-Z01" }),
    ).toBeVisible();
  });
});

describe("registered location layout completion", () => {
  const registration = (floorNumber?: number) => ({
    locationId: "named-a",
    buildingId: "pd",
    buildingName: "PD",
    buildingCode: "PD",
    code: "DOCK SHELF",
    name: "Dock shelf",
    layoutPending: true,
    ...(floorNumber === undefined ? {} : { floorNumber, floorId: "f2" }),
  });
  function seed(floorNumber?: number) {
    mocks.queries.set("finishedGoods/jobScanLocations:page", {
      ok: true,
      value: {
        status: "ready",
        page: [{ _id: "named-a", location: registration(floorNumber) }],
        items: [registration(floorNumber)],
        isDone: true,
        continueCursor: "",
      },
    });
    mocks.queries.set("storageLayouts/namedLayout:namedLocationLayoutTarget", {
      ok: true,
      value: {
        found: true,
        locationId: "named-a",
        code: "DOCK SHELF",
        version: 1,
        layoutPending: true,
        buildingStatus: "ACTIVE",
        ...(floorNumber === undefined ? {} : { floorNumber }),
      },
    });
    mocks.queries.set("storageLayouts/catalogue:getStorageBuildingLayout", {
      ok: true,
      value: {
        found: true,
        building: { ...building, floorCount: 2 },
        floors: [floor(), floor({ floorId: "f2", floorNumber: 2 })],
      },
    });
  }
  const catalogue = () => (
    <NamedLocationCatalogue
      warehouseId="warehouse-a"
      search=""
      status="ALL"
      building="ALL"
      floor="ALL"
    />
  );
  const fill = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });

  it.each(["en", "th"] as const)(
    "shows an equal registered %s name and code once while keeping a distinct name",
    (locale) => {
      // Registrations often use the code as their name.
      const same = {
        ...registration(),
        locationId: "named-b",
        code: "DOCK-1",
        name: "DOCK-1",
      };
      mocks.queries.set("finishedGoods/jobScanLocations:page", {
        ok: true,
        value: {
          status: "ready",
          page: [
            { _id: "named-a", location: registration() },
            { _id: "named-b", location: same },
          ],
          items: [registration(), same],
          isDone: true,
          continueCursor: "",
        },
      });
      renderWithIntl(<DraftGuardProvider>{catalogue()}</DraftGuardProvider>, {
        locale,
        workspace: false,
        preserveProviders: true,
      });
      const rows = within(
        screen.getByRole("region", {
          name:
            locale === "th" ? "จุดจัดเก็บที่ลงทะเบียน" : "Registered locations",
        }),
      ).getAllByRole("listitem");
      expect(within(rows[0]!).getByText("DOCK SHELF")).toBeVisible();
      expect(within(rows[0]!).getByText("Dock shelf")).toBeVisible();
      expect(within(rows[1]!).getAllByText("DOCK-1")).toHaveLength(1);
    },
  );

  it("locks an assigned floor, completes on that floor and consumes the dialog entry", async () => {
    seed(2);
    guarded(catalogue());
    fireEvent.click(
      screen.getByRole("button", { name: "Complete layout · DOCK SHELF" }),
    );
    await screen.findByRole("dialog", { name: "Complete layout · DOCK SHELF" });
    expect(screen.getByRole("combobox", { name: "Floor" })).toBeDisabled();
    expect(screen.getByTestId("named-floor-locked")).toHaveTextContent(
      "Registered on floor 2. Job records keep that floor",
    );
    fill("Width (m)", "1.2");
    fill("Depth (m)", "1");
    fill("X position (m)", "0");
    fill("Y position (m)", "0");
    fill("Maximum stack height (m)", "2.5");
    fireEvent.click(screen.getByRole("button", { name: "Add to floor plan" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      mutationFor("storageLayouts/namedLayout:completeNamedLocationLayout"),
    ).toHaveBeenCalledWith(expect.objectContaining({ floorNumber: 2 }));
    expect(
      await screen.findByText(
        "DOCK SHELF is now on floor 2. Its code and QR are unchanged.",
      ),
    ).toBeVisible();
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
    await nativeBack();
    expect(href()).toBe(ORIGIN);
  });

  it("explains a floor conflict refusal and keeps the measured draft", async () => {
    seed();
    mutationFor(
      "storageLayouts/namedLayout:completeNamedLocationLayout",
    ).mockResolvedValue({
      ok: true,
      value: {
        written: false,
        error: { code: "NAMED_LOCATION_FLOOR_CONFLICT", field: "floorNumber" },
      },
    });
    guarded(catalogue());
    fireEvent.click(
      screen.getByRole("button", { name: "Complete layout · DOCK SHELF" }),
    );
    await screen.findByRole("dialog", { name: "Complete layout · DOCK SHELF" });
    expect(screen.getByRole("combobox", { name: "Floor" })).toBeEnabled();
    fill("Width (m)", "1.2");
    fill("Depth (m)", "1");
    fill("X position (m)", "0");
    fill("Y position (m)", "0");
    fill("Maximum stack height (m)", "2.5");
    fireEvent.click(screen.getByRole("button", { name: "Add to floor plan" }));
    expect(
      await screen.findByText(/registered on another floor/),
    ).toBeVisible();
    expect(screen.getByLabelText("Width (m)")).toHaveValue(1.2);
  });

  it("Cancel closes the unsent registration layout after consent and the next Back leaves", async () => {
    seed();
    guarded(catalogue());
    fireEvent.click(
      screen.getByRole("button", { name: "Complete layout · DOCK SHELF" }),
    );
    await screen.findByRole("dialog", { name: "Complete layout · DOCK SHELF" });
    fill("Width (m)", "1.2");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await discardPrompt();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
    await nativeBack();
    expect(href()).toBe(ORIGIN);
  });
});

describe("building settings and creation", () => {
  it("native Back dismisses building settings before leaving the building", async () => {
    guarded(
      <BuildingSettingsDialog warehouseId="warehouse-a" building={building} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Edit building settings" }),
    );
    await screen.findByRole("dialog", { name: "Building settings" });
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(href()).toBe(BUILDING_URL);
    await nativeBack();
    expect(href()).toBe(ORIGIN);
  });

  it("native Back keeps a pending floor removal confirmation and its settings open", async () => {
    let finish!: (value: unknown) => void;
    mutationFor("storageLayouts/writes:removeTopStorageFloor").mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    guarded(
      <BuildingSettingsDialog
        warehouseId="warehouse-a"
        building={{ ...building, floorCount: 2 }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Edit building settings" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove empty floor 2" }),
    );
    const confirm = await screen.findByRole("dialog", {
      name: "Remove floor 2?",
    });
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Remove floor" }),
    );
    await nativeBack();
    expect(
      screen.getByRole("dialog", { name: "Remove floor 2?" }),
    ).toBeVisible();
    const keep = screen.queryByRole("button", { name: "Keep editing" });
    if (keep) fireEvent.click(keep);
    await act(async () =>
      finish({ ok: true, value: { written: true, documentId: "pd" } }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Remove floor 2?" }),
      ).toBeNull(),
    );
    expect(
      screen.getByRole("dialog", { name: "Building settings" }),
    ).toBeVisible();
    expect(screen.getByText("Floor 2 removed.")).toBeVisible();
  });

  it("blocks native Back while building creation is in flight", async () => {
    window.history.pushState({}, "", "/en/master-data/storage-layouts/new");
    let finish!: (value: unknown) => void;
    mutationFor("storageLayouts/writes:createStorageBuilding").mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    guarded(<NewStorageBuildingForm />);
    const fill = (name: RegExp, value: string, role = "spinbutton") =>
      fireEvent.change(screen.getByRole(role, { name }), {
        target: { value },
      });
    fill(/Building code/, "PD", "textbox");
    fill(/Building name/, "PD", "textbox");
    fill(/Width/, "20");
    fill(/Depth/, "11.96");
    fill(/Floor height/, "4");
    fireEvent.click(screen.getByRole("button", { name: "Create building" }));
    for (const field of [
      ...screen.getAllByRole("textbox"),
      ...screen.getAllByRole("spinbutton"),
    ])
      expect(field).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Building code" })).toHaveValue(
      "PD",
    );
    expect(screen.getByRole("spinbutton", { name: "Depth (m)" })).toHaveValue(
      11.96,
    );
    await nativeBack();
    expect(window.location.pathname).toBe(
      "/en/master-data/storage-layouts/new",
    );
    const keep = screen.queryByRole("button", { name: "Keep editing" });
    if (keep) fireEvent.click(keep);
    await act(async () =>
      finish({
        ok: true,
        value: { written: true, documentId: "pd-new", replayed: false },
      }),
    );
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith(
        "/master-data/storage-layouts/pd-new",
      ),
    );
  });
});

describe("layout task intent", () => {
  it("separates find, store and edit tasks and keeps viewing read-only", async () => {
    guarded(workspace([floor({ storageZones: [zone()] })]));
    const tasks = screen.getByRole("group", { name: "Task" });
    expect(
      within(tasks).getByRole("button", { name: "Find and view" }),
    ).toHaveAttribute("aria-pressed", "true");
    // Storing is the existing Finished goods selection flow; a draft
    // building cannot store yet, and nothing implies a selected unit.
    expect(
      within(tasks).getByRole("button", { name: "Store goods" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Storing is available after the building is activated."),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Add storage spot" }),
    ).toBeNull();
    fireEvent.click(
      within(tasks).getByRole("button", { name: "Edit floor 1" }),
    );
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    expect(
      screen.getByRole("button", { name: "Add storage spot" }),
    ).toBeVisible();
    expect(params().get("kept")).toBe("yes");
    expect(window.location.hash).toBe("#map");
  });

  it("links an active building's Store task to the inventory selection flow", () => {
    guarded(
      workspace([floor({ storageZones: [zone()] })], {
        ...building,
        status: "ACTIVE",
      }),
    );
    const store = within(screen.getByRole("group", { name: "Task" })).getByRole(
      "link",
      { name: "Store goods" },
    );
    expect(store).toHaveAttribute("href", "/finished-goods");
    expect(store).toHaveAccessibleDescription(
      "Choose a unit in Finished goods, then use Store to pick its spot here.",
    );
    expect(
      screen.getByText("Browse spots and stock. Nothing is changed."),
    ).toBeVisible();
  });

  it("opens layout help with the business checklist and QR explanation", async () => {
    guarded(
      workspace([
        floor({ storageZones: [zone({ mode: "RACK", positions: [] })] }),
      ]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Layout help" }));
    const help = await screen.findByRole("dialog", {
      name: "Set up a storage layout",
    });
    const items = within(help).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Building record saved · Done",
      "At least one floor saved · Done",
      "At least one storage spot saved · Done",
      "Exact positions added for rack, platform or grid spots (optional) · To do",
      "Building activated · To do",
    ]);
    expect(help).toHaveTextContent("Spot QR and exact position QR");
    expect(help).toHaveTextContent(
      "Checklist based on this building’s saved layout, plus how its QRs work.",
    );
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(href()).toBe(BUILDING_URL);
  });

  it.each(["en", "th"] as const)(
    "describes saved checklist facts without claiming physical verification (%s)",
    async (locale) => {
      const copy = messagesFor(locale).StorageLayouts.layoutActions.help;
      renderWithIntl(<LayoutHelpDialog building={building} floors={[]} />, {
        locale,
        workspace: false,
      });
      fireEvent.click(screen.getByRole("button", { name: copy.open }));
      const help = await screen.findByRole("dialog", { name: copy.title });
      expect(help).toHaveAccessibleDescription(copy.description);
      expect(
        within(help)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual([
        `${copy.step.building} · ${copy.done}`,
        `${copy.step.floors} · ${copy.todo}`,
        `${copy.step.spots} · ${copy.todo}`,
        `${copy.step.positions} · ${copy.notNeeded}`,
        `${copy.step.activate} · ${copy.todo}`,
      ]);
      expect(help).toHaveTextContent(copy.qrBody);
      expect(copy.description).toBe(
        locale === "en"
          ? "Checklist based on this building’s saved layout, plus how its QRs work."
          : "รายการตรวจจากผังอาคารที่บันทึกไว้ และวิธีใช้ QR",
      );
    },
  );
});

describe("storage foreground caller regressions", () => {
  it.each(["en", "th"] as const)(
    "keeps unavailable-area form before preview in keyboard order and preserves owned dirty closure (%s)",
    async (locale) => {
      const text = messagesFor(locale).StorageLayouts;
      renderWithIntl(<DraftGuardProvider>{workspace()}</DraftGuardProvider>, {
        locale,
        workspace: false,
        preserveProviders: true,
      });
      fireEvent.click(
        screen.getByRole("button", {
          name: text.editFloor.replace("{floor}", "1"),
        }),
      );
      const opener = screen.getByRole("button", { name: text.addZone });
      fireEvent.click(opener);
      const area = await screen.findByRole("dialog", {
        name: text.addReservedZoneTitle,
      });
      const name = within(area).getByRole("textbox", { name: text.zoneLabel });
      const depth = within(area).getByRole("spinbutton", {
        name: text.zoneDepth,
      });
      const plan = within(area).getByRole("button", { name: text.planView });
      expect(
        name.compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      depth.focus();
      await userEvent.setup().tab();
      expect(plan).toHaveFocus();
      await userEvent.setup().tab({ shift: true });
      expect(depth).toHaveFocus();
      fireEvent.change(name, { target: { value: "Retained area draft" } });
      fireEvent.click(within(area).getByRole("button", { name: text.cancel }));
      let guard = await screen.findByRole("dialog", {
        name: locale === "th" ? "ละทิ้งการเปลี่ยนแปลง?" : "Discard changes?",
      });
      fireEvent.click(
        within(guard).getByRole("button", {
          name: locale === "th" ? "แก้ไขต่อ" : "Keep editing",
        }),
      );
      expect(name).toHaveValue("Retained area draft");
      fireEvent.click(
        within(area).getByRole("button", { name: text.closeDialog }),
      );
      guard = await screen.findByRole("dialog", {
        name: locale === "th" ? "ละทิ้งการเปลี่ยนแปลง?" : "Discard changes?",
      });
      fireEvent.click(
        within(guard).getByRole("button", {
          name: locale === "th" ? "ละทิ้งการเปลี่ยนแปลง" : "Discard changes",
        }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(opener).toHaveFocus());
      expect(params().get("editing")).toBe("1");
      await nativeBack();
      await waitFor(() => expect(params().get("editing")).toBeNull());
      await nativeBack();
      await waitFor(() => expect(href()).toBe(ORIGIN));
      for (const mutation of mocks.mutations.values())
        expect(mutation).not.toHaveBeenCalled();
    },
  );

  it("native Back dismisses the mobile location inspector before leaving the building", async () => {
    const original = window.matchMedia;
    const media = vi
      .spyOn(window, "matchMedia")
      .mockImplementation((query) => ({
        ...original(query),
        matches: [
          "(max-width: 580px)",
          "(max-width: 850px)",
          "(max-width: 1099px)",
          "(max-width: 1399px)",
        ].includes(query),
      }));
    try {
      guarded(workspace([floor({ storageZones: [zone()] })]));
      fireEvent.click(
        screen.getByRole("button", {
          name: "Select location PD-F01-Z01 · Rack A",
        }),
      );
      expect(
        await screen.findByRole("dialog", { name: "Location details" }),
      ).toBeVisible();
      await nativeBack();
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(href()).toBe(BUILDING_URL);
      expect(
        screen.getByRole("button", {
          name: "Select location PD-F01-Z01 · Rack A",
        }),
      ).toHaveAttribute("aria-pressed", "true");
      await nativeBack();
      expect(href()).toBe(ORIGIN);
    } finally {
      media.mockRestore();
    }
  });

  it("native Back guards unsent unavailable-area edits and keeps the area draft", async () => {
    guarded(workspace());
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await openFloorDimensions();
    fireEvent.click(
      screen.getByRole("button", { name: "Add unavailable area" }),
    );
    const area = await screen.findByRole("dialog", {
      name: "Add unavailable area",
    });
    fireEvent.change(within(area).getByRole("textbox", { name: "Name" }), {
      target: { value: "Unsent lift core" },
    });
    await nativeBack();
    const guard = await discardPrompt();
    fireEvent.click(
      within(guard).getByRole("button", { name: "Keep editing" }),
    );
    expect(within(area).getByRole("textbox", { name: "Name" })).toHaveValue(
      "Unsent lift core",
    );
    expect(href()).toContain("editing=1");
    expect(mocks.mutations.size).toBeGreaterThan(0);
    for (const mutation of mocks.mutations.values())
      expect(mutation).not.toHaveBeenCalled();
  });

  it("discarding only the unavailable-area foreground retains dirty floor dimensions", async () => {
    guarded(workspace());
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    fireEvent.change(await openFloorDimensions(), {
      target: { value: "19.995" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Add unavailable area" }),
    );
    const area = await screen.findByRole("dialog", {
      name: "Add unavailable area",
    });
    fireEvent.change(within(area).getByRole("textbox", { name: "Name" }), {
      target: { value: "Discard only this" },
    });
    await nativeBack();
    fireEvent.click(
      within(await discardPrompt()).getByRole("button", { name: /Discard/ }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Add unavailable area" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
    expect(params().get("editing")).toBe("1");
    await nativeBack();
    expect(await prompt()).toBeVisible();
    fireEvent.click(
      within(await prompt()).getByRole("button", { name: "Keep editing" }),
    );
    expect(screen.getByRole("spinbutton", { name: "Width (m)" })).toHaveValue(
      19.995,
    );
  });

  it("native Back cancels exact position archive before dismissing its retained manager", async () => {
    const exact = {
      positionId: "p1",
      revision: "2:2",
      locationId: "l1",
      code: "PD-F01-Z01-P1",
      label: "P1",
      qrValue: "ISAS:LOCATION:1:l1",
      kind: "FLOOR" as const,
      isDefault: false,
      xMm: 0,
      yMm: 0,
      widthMm: 1000,
      depthMm: 1000,
      breadcrumb: "",
      placements: [],
    };
    const close = vi.fn();
    guarded(
      <StoragePositionsDialog
        warehouseId="warehouse-a"
        zone={zone({ mode: "FLOOR_POSITIONS", positions: [exact] })}
        onClose={close}
      />,
    );
    const archiveButton = await screen.findByRole("button", {
      name: "Archive PD-F01-Z01-P1",
    });
    const managerHref = href();
    fireEvent.click(archiveButton);
    expect(
      await screen.findByRole("dialog", { name: "Archive PD-F01-Z01-P1" }),
    ).toBeVisible();
    await nativeBack();
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Archive PD-F01-Z01-P1" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("dialog", { name: "Exact positions · PD-F01-Z01" }),
    ).toBeVisible();
    expect(
      mutationFor("storageLayouts/zones:archiveStoragePosition"),
    ).not.toHaveBeenCalled();
    expect(href()).toBe(managerHref);
    await nativeBack();
    expect(close).toHaveBeenCalledOnce();
    expect(href()).toBe(BUILDING_URL);
  });
});

describe("live completion owners", () => {
  const panel = (zones: StorageZoneRow[]) => (
    <StorageZonesPanel
      warehouseId="warehouse-a"
      buildingId="pd"
      floorNumber={1}
      floorWidthMm={10_000}
      floorDepthMm={10_000}
      floorHeightMm={4_000}
      zones={zones}
    />
  );
  const deferred = (name: string) => {
    let finish!: (value: unknown) => void;
    mutationFor(name).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    return (
      value: unknown = {
        ok: true,
        value: { written: true, documentId: "doc", replayed: false },
      },
    ) => act(async () => finish(value));
  };

  it("a saved spot edit consumes its editor entry and the next Back leaves the building", async () => {
    guarded(panel([zone()]));
    fireEvent.click(screen.getByRole("button", { name: "Edit Rack A" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Edit storage spot",
    });
    await waitFor(() => expect(window.location.search).toMatch(/overlay/));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Saved name" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
    expect(
      screen.queryByRole("dialog", { name: "Discard changes?" }),
    ).toBeNull();
    await nativeBack();
    expect(href()).toBe(ORIGIN);
  });

  it("an older spot save cannot close a newer spot edit intent that replaced it", async () => {
    const finish = deferred("storageLayouts/zones:updateStorageZone");
    const b = zone({
      zoneId: "zone-b",
      locationId: "location-b",
      code: "PD-F01-Z02",
      label: "Rack B",
      xMm: 5_000,
    });
    guarded(panel([zone(), b]));
    fireEvent.click(screen.getByRole("button", { name: "Edit Rack A" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Edit storage spot",
    });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Rack A renamed" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );
    // A link intent for another spot arrives while the first save runs.
    act(() =>
      updateBrowserQuery((query) => query.set("editZone", "zone-b"), {
        event: "storage-workspace-state",
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(
        "Rack B",
      ),
    );
    await finish();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(
      screen.queryByRole("dialog", { name: "Discard changes?" }),
    ).toBeNull();
    expect(
      screen.getByRole("dialog", { name: "Edit storage spot" }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Rack B");
    expect(params().get("editZone")).toBe("zone-b");
  });

  it("a spot save that resolves after unmount leaves the next route's edit intent alone", async () => {
    const finish = deferred("storageLayouts/zones:updateStorageZone");
    const view = guarded(panel([zone()]));
    fireEvent.click(screen.getByRole("button", { name: "Edit Rack A" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Edit storage spot",
    });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Late" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );
    view.unmount();
    window.history.pushState(
      {},
      "",
      "/en/master-data/storage-layouts/other?floor=7&editZone=zone-b#keep",
    );
    const index = window.history.state.appNavigationIndex;
    await finish();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(href()).toBe(
      "/en/master-data/storage-layouts/other?floor=7&editZone=zone-b#keep",
    );
    expect(window.history.state.appNavigationIndex).toBe(index);
  });

  it("clean native Forward reopens the same spot editor from its saved values", async () => {
    guarded(panel([zone()]));
    fireEvent.click(screen.getByRole("button", { name: "Edit Rack A" }));
    await screen.findByRole("dialog", { name: "Edit storage spot" });
    await waitFor(() => expect(window.location.search).toMatch(/overlay/));
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await nativeForward();
    expect(
      await screen.findByRole("dialog", { name: "Edit storage spot" }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Rack A");
  });

  it("remount retirement consumes the old spot entry before the next Back and stale editZone links open nothing", async () => {
    window.history.replaceState(
      {},
      "",
      `${BUILDING_URL.replace("#map", "")}&editZone=missing-zone#map`,
    );
    const first = guarded(panel([zone()]));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit Rack A" }));
    await screen.findByRole("dialog", { name: "Edit storage spot" });
    await waitFor(() => expect(window.location.search).toMatch(/overlay/));
    first.unmount();
    guarded(panel([zone()]));
    await waitFor(() => expect(window.location.search).not.toMatch(/overlay/));
    expect(screen.queryByRole("dialog")).toBeNull();
    await nativeBack();
    expect(href()).toBe(ORIGIN);
  });

  it("native Back after the first remount frame consumes orphan ownership before leaving", async () => {
    const first = guarded(panel([zone()]));
    fireEvent.click(screen.getByRole("button", { name: "Edit Rack A" }));
    await screen.findByRole("dialog", { name: "Edit storage spot" });
    first.unmount();
    guarded(panel([zone()]));
    await act(async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await nativeBack();
    expect(href()).toBe(ORIGIN);
  });

  const grid = zone({
    mode: "FLOOR_POSITIONS",
    positions: [
      {
        positionId: "p1",
        revision: "2:2",
        locationId: "l1",
        code: "PD-F01-Z01-P1",
        label: "P1",
        qrValue: "ISAS:LOCATION:1:l1",
        kind: "FLOOR",
        isDefault: false,
        xMm: 0,
        yMm: 0,
        widthMm: 1_000,
        depthMm: 1_000,
        breadcrumb: "",
        placements: [],
      },
    ],
  });

  it("retiring nested position dialogs coalesces one traversal before the next native Back", async () => {
    const first = guarded(
      <StoragePositionsDialog
        warehouseId="warehouse-a"
        zone={grid}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Archive PD-F01-Z01-P1" }),
    );
    await screen.findByRole("dialog", { name: "Archive PD-F01-Z01-P1" });
    expect(
      [...params().keys()].filter((key) => key.startsWith("overlay")),
    ).toHaveLength(2);
    first.unmount();
    guarded(
      <StoragePositionsDialog
        warehouseId="warehouse-a"
        zone={undefined}
        onClose={vi.fn()}
      />,
    );
    await act(async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
    });
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
    expect(screen.queryByRole("dialog")).toBeNull();
    await nativeBack();
    expect(href()).toBe(ORIGIN);
  });

  it("StrictMode re-registration preserves a live position dialog instead of retiring its entry", async () => {
    const close = vi.fn();
    guarded(
      <StrictMode>
        <StoragePositionsDialog
          warehouseId="warehouse-a"
          zone={grid}
          onClose={close}
        />
      </StrictMode>,
    );
    await screen.findByRole("dialog", { name: "Exact positions · PD-F01-Z01" });
    await act(async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
    });
    expect(
      screen.getByRole("dialog", { name: "Exact positions · PD-F01-Z01" }),
    ).toBeVisible();
    expect(
      [...params().keys()].filter((key) => key.startsWith("overlay")),
    ).toHaveLength(1);
    await nativeBack();
    expect(close).toHaveBeenCalledOnce();
    expect(href()).toBe(BUILDING_URL);
  });

  it("a saved position edit returns to the manager, then Back closes the manager, then leaves", async () => {
    guarded(panel([grid]));
    fireEvent.click(
      screen.getByRole("button", { name: "Exact positions · PD-F01-Z01" }),
    );
    await screen.findByRole("dialog", { name: "Exact positions · PD-F01-Z01" });
    fireEvent.click(screen.getByRole("button", { name: "Edit PD-F01-Z01-P1" }));
    const form = await screen.findByRole("form", { name: "Save position" });
    fireEvent.change(within(form).getByLabelText("Position label"), {
      target: { value: "Marker 1" },
    });
    fireEvent.click(
      within(form).getByRole("button", { name: "Save position" }),
    );
    await waitFor(() => expect(params().get("positionEdit")).toBeNull());
    expect(
      screen.getByRole("dialog", { name: "Exact positions · PD-F01-Z01" }),
    ).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(href()).toBe(BUILDING_URL);
    await nativeBack();
    expect(href()).toBe(ORIGIN);
  });

  it("a position save that resolves after unmount does not traverse the next route", async () => {
    const finish = deferred("storageLayouts/zones:updateStoragePosition");
    const view = guarded(
      <StoragePositionsDialog
        warehouseId="warehouse-a"
        zone={grid}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit PD-F01-Z01-P1" }),
    );
    const form = await screen.findByRole("form", { name: "Save position" });
    fireEvent.change(within(form).getByLabelText("Position label"), {
      target: { value: "Late" },
    });
    fireEvent.click(
      within(form).getByRole("button", { name: "Save position" }),
    );
    view.unmount();
    window.history.pushState({}, "", "/en/other?positionEdit=1&keep=yes");
    const index = window.history.state.appNavigationIndex;
    await finish();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(href()).toBe("/en/other?positionEdit=1&keep=yes");
    expect(window.history.state.appNavigationIndex).toBe(index);
  });

  it("clean native Forward reopens the positions manager for the same spot", async () => {
    guarded(panel([grid]));
    fireEvent.click(
      screen.getByRole("button", { name: "Exact positions · PD-F01-Z01" }),
    );
    await screen.findByRole("dialog", { name: "Exact positions · PD-F01-Z01" });
    await waitFor(() => expect(window.location.search).toMatch(/overlay/));
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await nativeForward();
    expect(
      await screen.findByRole("dialog", {
        name: "Exact positions · PD-F01-Z01",
      }),
    ).toBeVisible();
    expect(
      within(
        screen.getByRole("dialog", { name: "Exact positions · PD-F01-Z01" }),
      ).getByText("PD-F01-Z01-P1"),
    ).toBeVisible();
  });

  it("applying an unavailable area consumes only its dialog and keeps the floor draft guarded", async () => {
    guarded(workspace());
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    fireEvent.click(
      screen.getByRole("button", { name: "Add unavailable area" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Add unavailable area",
    });
    await waitFor(() => expect(window.location.search).toMatch(/overlay/));
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add to floor draft" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(window.location.search).not.toMatch(/overlay/));
    expect(params().get("editing")).toBe("1");
    expect(screen.getByText("Unsaved floor draft")).toBeVisible();
    await nativeBack();
    await prompt();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    expect(screen.getAllByText("Unavailable area 1").length).toBeGreaterThan(0);
  });
});

describe("compact workspace spot completion", () => {
  const en = messagesFor("en").StorageLayouts;
  const th = messagesFor("th").StorageLayouts;
  const guardedIn = (locale: "en" | "th", ui: ReactNode) =>
    renderWithIntl(<DraftGuardProvider>{ui}</DraftGuardProvider>, {
      locale,
      workspace: false,
      preserveProviders: true,
    });
  const EDITING_URL =
    "/en/master-data/storage-layouts/pd?floor=1&view=storage&kept=yes&editing=1#map";
  // After a settled save, any dialog left (editor or guard prompt) is a defect.
  const falsePrompt = () => screen.queryByRole("dialog");

  it.each([
    ["en", en],
    ["th", th],
  ] as const)(
    "a compact workspace spot create closes through its live owner without a draft prompt, keeps its receipt, and the next Back closes the floor editor (%s)",
    async (locale, text) => {
      const create = mutationFor("storageLayouts/zones:createStorageZone");
      guardedIn(locale, workspace());
      fireEvent.click(
        screen.getByRole("button", {
          name: text.editFloor.replace("{floor}", "1"),
        }),
      );
      await waitFor(() => expect(params().get("editing")).toBe("1"));
      fireEvent.click(
        await screen.findByRole("button", { name: text.addStorageZone }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: text.addStorageZoneTitle,
      });
      await waitFor(() => expect(window.location.search).toMatch(/overlay/));
      fireEvent.change(
        within(dialog).getByRole("textbox", { name: text.zoneLabel }),
        { target: { value: "New rack" } },
      );
      fireEvent.click(
        within(dialog).getByRole("button", { name: text.createStorageZone }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(href()).toBe(EDITING_URL));
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(falsePrompt()).toBeNull();
      expect(create).toHaveBeenCalledOnce();
      expect(screen.getByTestId("storage-zone-receipt")).toHaveTextContent(
        text.storageZoneCreated,
      );
      expect(screen.getByTestId("storage-zone-receipt")).toBeVisible();
      await nativeBack();
      expect(href()).toBe(BUILDING_URL);
      expect(falsePrompt()).toBeNull();
      await nativeBack();
      expect(href()).toBe(ORIGIN);
    },
  );

  it.each(["browsing", "editing"] as const)(
    "a compact workspace spot rename while %s closes without a draft prompt, keeps its receipt, and consumes its entry",
    async (mode) => {
      const update = mutationFor("storageLayouts/zones:updateStorageZone");
      guarded(workspace([floor({ storageZones: [zone()] })]));
      if (mode === "editing") {
        fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
        await waitFor(() => expect(params().get("editing")).toBe("1"));
      }
      const before = href();
      fireEvent.click(
        screen.getByRole("button", {
          name: "Select location PD-F01-Z01 · Rack A",
        }),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Edit Rack A" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Edit storage spot",
      });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
        target: { value: "Renamed" },
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Save changes" }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() =>
        expect(window.location.search).not.toMatch(/overlay|editZone/),
      );
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(falsePrompt()).toBeNull();
      expect(update).toHaveBeenCalledOnce();
      expect(href()).toBe(before);
      expect(
        screen.getByText(
          "Storage spot saved. Its code and QR label are unchanged.",
        ),
      ).toBeVisible();
      await nativeBack();
      expect(falsePrompt()).toBeNull();
      if (mode === "editing") {
        expect(href()).toBe(BUILDING_URL);
        await nativeBack();
      }
      expect(href()).toBe(ORIGIN);
    },
  );

  it("a compact inspector archive keeps its receipt after the archived spot leaves the live floor", async () => {
    const archive = mutationFor("storageLayouts/zones:archiveStorageZone");
    const view = guarded(workspace([floor({ storageZones: [zone()] })]));
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Select location PD-F01-Z01 · Rack A",
      }),
    );
    const inspector = await screen.findByRole("complementary", {
      name: "Selected location",
    });
    fireEvent.click(
      within(inspector).getByRole("button", { name: "Archive spot" }),
    );
    const confirm = await screen.findByRole("dialog", {
      name: "Archive PD-F01-Z01 · Rack A?",
    });
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Archive spot" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(archive).toHaveBeenCalledOnce();
    // The live subscription then drops the archived spot from the floor.
    view.rerender(
      <DraftGuardProvider>{workspace([floor()])}</DraftGuardProvider>,
    );
    expect(screen.getByTestId("storage-zone-receipt")).toHaveTextContent(
      "Storage spot archived.",
    );
    await waitFor(() => expect(window.location.search).not.toMatch(/overlay/));
    expect(falsePrompt()).toBeNull();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
  });

  it("a pending compact spot create keeps its editor through native Back, then closes without a draft prompt once settled", async () => {
    let finish!: (value: unknown) => void;
    mutationFor("storageLayouts/zones:createStorageZone").mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    guarded(workspace());
    fireEvent.click(screen.getByRole("button", { name: "Edit floor 1" }));
    await waitFor(() => expect(params().get("editing")).toBe("1"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Add storage spot" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Add storage spot",
    });
    await waitFor(() => expect(window.location.search).toMatch(/overlay/));
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create storage spot" }),
    );
    await nativeBack();
    expect(
      screen.getByRole("dialog", { name: "Add storage spot" }),
    ).toBeVisible();
    expect(params().get("editing")).toBe("1");
    const keep = screen.queryByRole("button", { name: "Keep editing" });
    if (keep) fireEvent.click(keep);
    await act(async () =>
      finish({
        ok: true,
        value: { written: true, documentId: "zone-new", replayed: false },
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Add storage spot" }),
      ).toBeNull(),
    );
    await waitFor(() => expect(href()).toBe(EDITING_URL));
    expect(falsePrompt()).toBeNull();
    expect(screen.getByTestId("storage-zone-receipt")).toHaveTextContent(
      "Storage spot created.",
    );
  });
});

describe("registered location dialog history", () => {
  function seed() {
    const registration = {
      locationId: "named-a",
      buildingId: "pd",
      buildingName: "PD",
      buildingCode: "PD",
      code: "DOCK SHELF",
      name: "Dock shelf",
      layoutPending: true,
    };
    mocks.queries.set("finishedGoods/jobScanLocations:page", {
      ok: true,
      value: {
        status: "ready",
        page: [{ _id: "named-a", location: registration }],
        items: [registration],
        isDone: true,
        continueCursor: "",
      },
    });
    mocks.queries.set("storageLayouts/namedLayout:namedLocationLayoutTarget", {
      ok: true,
      value: {
        found: true,
        locationId: "named-a",
        code: "DOCK SHELF",
        version: 1,
        layoutPending: true,
        buildingStatus: "ACTIVE",
      },
    });
    mocks.queries.set("storageLayouts/catalogue:getStorageBuildingLayout", {
      ok: true,
      value: { found: true, building, floors: [floor()] },
    });
  }
  const catalogue = () => (
    <NamedLocationCatalogue
      warehouseId="warehouse-a"
      search=""
      status="ALL"
      building="ALL"
      floor="ALL"
    />
  );

  it("clean native Forward reopens an unfinished registration layout, but not a completed one", async () => {
    seed();
    guarded(catalogue());
    const open = () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Complete layout · DOCK SHELF" }),
      );
    open();
    await screen.findByRole("dialog", { name: "Complete layout · DOCK SHELF" });
    await waitFor(() => expect(window.location.search).toMatch(/overlay/));
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await nativeForward();
    expect(
      await screen.findByRole("dialog", {
        name: "Complete layout · DOCK SHELF",
      }),
    ).toBeVisible();
    const fill = (name: string, value: string) =>
      fireEvent.change(screen.getByLabelText(name), { target: { value } });
    fill("Width (m)", "1.2");
    fill("Depth (m)", "1");
    fill("X position (m)", "0");
    fill("Y position (m)", "0");
    fill("Maximum stack height (m)", "2.5");
    fireEvent.click(screen.getByRole("button", { name: "Add to floor plan" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(BUILDING_URL));
    await nativeForward();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByText(
        "DOCK SHELF is now on floor 1. Its code and QR are unchanged.",
      ),
    ).toBeVisible();
  });
});
