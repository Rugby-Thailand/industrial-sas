import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { trackAppHistory } from "@/lib/browser/appHistory";
import type { StorageZoneRow } from "@/lib/convex/storageLayoutApi";
import { PrintFloorLabels, SpotQrButton } from "./FloorLabels";

const ORIGIN = "/en/finished-goods?origin=1#records";
const FLOOR = "/en/master-data/storage-layouts/b1?floor=2#map";
const here = () =>
  window.location.pathname + window.location.search + window.location.hash;
let releaseHistory: () => void = () => {};

beforeEach(() => {
  window.history.replaceState(null, "", ORIGIN);
  releaseHistory = trackAppHistory();
  window.history.pushState(null, "", FLOOR);
});
afterEach(() => {
  releaseHistory();
  cleanup();
  vi.restoreAllMocks();
});

const zone = (index: number, positions = 0): StorageZoneRow =>
  ({
    zoneId: `zone-${index}`,
    locationId: `location-${index}`,
    code: `B1-F02-Z${String(index).padStart(2, "0")}`,
    label: `Spot ${index}`,
    qrValue: `ISAS:LOCATION:1:location-${index}`,
    xMm: 0,
    yMm: 0,
    widthMm: 1_000,
    depthMm: 1_000,
    maxStackHeightMm: 2_000,
    mode: positions ? "RACK" : "SIMPLE",
    placements: [],
    positions: [
      {
        locationId: `location-${index}`,
        code: `B1-F02-Z${String(index).padStart(2, "0")}`,
        label: `Spot ${index}`,
        qrValue: `ISAS:LOCATION:1:location-${index}`,
        kind: "DEFAULT",
        isDefault: true,
        breadcrumb: "Floor 2",
        placements: [],
      },
      ...Array.from({ length: positions }, (_, slot) => ({
        locationId: `slot-${index}-${slot}`,
        code: `B1-F02-Z${String(index).padStart(2, "0")}-P${slot + 1}`,
        label: `Bay ${slot + 1}`,
        qrValue: `ISAS:LOCATION:1:slot-${index}-${slot}`,
        kind: "RACK_SLOT",
        isDefault: false,
        breadcrumb: "Floor 2",
        placements: [],
      })),
    ],
  }) as unknown as StorageZoneRow;

it("opens a spot QR on demand and native Back closes it before the next Back restores the origin", async () => {
  renderWithIntl(
    <SpotQrButton code="B1-F02-Z01" name="Spot 1" qrValue="QR-1" />,
    { locale: "en", workspace: false, preserveProviders: true },
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Show QR for B1-F02-Z01" }),
  );
  const dialog = await screen.findByRole("dialog", { name: "Spot 1" });
  expect(
    within(dialog).getByRole("img", { name: "QR code for B1-F02-Z01" }),
  ).toBeVisible();
  await waitFor(() => expect(window.location.search).toMatch(/overlay/));
  act(() => window.history.back());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(here()).toBe(FLOOR);
  act(() => window.history.back());
  await waitFor(() => expect(here()).toBe(ORIGIN));
});

it("prints every label of a 20-spot floor in three actions without writing", async () => {
  const zones = [
    ...Array.from({ length: 19 }, (_, index) => zone(index + 1)),
    zone(20, 2),
  ];
  const printed = document.implementation.createHTMLDocument("print");
  const print = vi.fn();
  const open = vi.spyOn(window, "open").mockReturnValue({
    document: printed,
    focus: vi.fn(),
    print,
    opener: window,
  } as unknown as Window);
  renderWithIntl(<PrintFloorLabels floorNumber={2} zones={zones} />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  // 1: open the floor's label sheet.
  fireEvent.click(
    screen.getByRole("button", { name: "Print QR labels for floor 2" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "QR labels · Floor 2",
  });
  expect(dialog).toHaveTextContent("22 labels");
  expect(within(dialog).getAllByRole("img")).toHaveLength(22);
  // 2: print; 3 is the browser's own print dialog.
  fireEvent.click(within(dialog).getByRole("button", { name: "Print" }));
  expect(open).toHaveBeenCalledExactlyOnceWith("", "_blank");
  expect(print).toHaveBeenCalledTimes(1);
  expect(printed.title).toBe("QR labels · Floor 2");
  expect(printed.querySelectorAll("[data-label]")).toHaveLength(22);
  expect(printed.body.textContent).toContain("B1-F02-Z20-P2");
  expect(printed.querySelectorAll("script")).toHaveLength(0);
});

it("explains a blocked print window and keeps the label sheet open", async () => {
  vi.spyOn(window, "open").mockReturnValue(null);
  renderWithIntl(<PrintFloorLabels floorNumber={1} zones={[zone(1)]} />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Print QR labels for floor 1" }),
  );
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Print" }));
  expect(within(dialog).getByRole("alert")).toHaveTextContent(
    "Your browser blocked the print window.",
  );
});

it("native Back closes the floor label sheet before the next Back restores the origin", async () => {
  renderWithIntl(<PrintFloorLabels floorNumber={1} zones={[zone(1)]} />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Print QR labels for floor 1" }),
  );
  await screen.findByRole("dialog");
  await waitFor(() => expect(window.location.search).toMatch(/overlay/));
  act(() => window.history.back());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(here()).toBe(FLOOR);
  act(() => window.history.back());
  await waitFor(() => expect(here()).toBe(ORIGIN));
});
