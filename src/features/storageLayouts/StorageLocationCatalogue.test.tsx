import { getFunctionName } from "convex/server";
import {
  act,
  fireEvent,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { axe } from "jest-axe";
const mock = vi.hoisted(() => ({
  scannedTickets: vi.fn(),
  rows: [] as unknown[],
  ok: true,
  userId: "user",
  orgId: "org",
  options: null as Array<
    Array<{
      buildingId: string;
      buildingCode: string;
      buildingName: string;
      floorCount: number;
    }>
  > | null,
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ userId: mock.userId, orgId: mock.orgId }),
}));
vi.mock("convex/react", () => ({
  useMutation: () => vi.fn(),
  useConvex: () => ({ query: vi.fn() }),
  useAction: () => vi.fn(),
  useQuery: (
    ref: Parameters<typeof getFunctionName>[0],
    args: Record<string, unknown> | "skip",
  ) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    const rows = mock.rows as (typeof row)[];
    if (name.endsWith(":searchPage"))
      return {
        ok: true,
        value: {
          status: "ready",
          isDone: true,
          continueCursor: "",
          items: [
            {
              locationId: "locationa",
              zoneId: "zone-a",
              code: "A-F04-Z01",
              name: "FG-1",
              buildingId: "building-a",
              floorNumber: 4,
            },
          ],
        },
      };
    if (name.endsWith(":buildingOptions"))
      return { ok: true, value: { status: "ready", isDone: true, page: [] } };
    if (name.endsWith(":listJobScans")) return mock.scannedTickets(args);
    if (name.endsWith(":detail"))
      return {
        ok: mock.ok,
        value: rows.find((row) => row.zoneId === args.zoneId),
      };
    if (name.endsWith(":options"))
      return {
        ok: mock.ok,
        value: {
          status: "ready",
          page: mock.options
            ? mock.options[args.cursor ? 1 : 0]
            : rows.map((row) => ({ ...row, floorCount: row.floorNumber })),
          isDone: !mock.options || !!args.cursor,
          continueCursor: mock.options && !args.cursor ? "more" : "",
        },
      };
    const page = rows.filter(
      (row) =>
        (!args.occupancy ||
          args.occupancy ===
            (row.storedUnits > 0
              ? "OCCUPIED"
              : row.reservedUnits > 0
                ? "RESERVED"
                : "EMPTY")) &&
        (!args.status || row.status === args.status) &&
        (!args.buildingId || row.buildingId === args.buildingId) &&
        (args.floorNumber === undefined ||
          row.floorNumber === args.floorNumber) &&
        `${row.label} ${row.code} ${row.buildingName} ${row.positions.map((p) => `${p.label} ${p.code}`).join(" ")}`
          .toLowerCase()
          .includes(String(args.search ?? "").toLowerCase()),
    );
    return {
      ok: mock.ok,
      value: { status: "ready", page, isDone: true, continueCursor: "" },
    };
  },
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    permissionsReady: true,
    navigationPermissions: ["masterData.storageLayout.read"],
  }),
}));
vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).effectiveGrantsModule(
    original,
    () => ["finishedGoods.operations.manage", "finishedGoods.scanRecords.read"],
  ),
);
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { messagesFor } from "@/i18n/messages";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { chooseOption } from "@tests/fixtures/select-control";
import { StorageLocationCatalogue } from "./StorageLocationCatalogue";
const row = {
  warehouseId: "warehouse-a",
  zoneId: "zone-a",
  locationId: "locationa",
  storedUnits: 1,
  reservedUnits: 0,
  label: "FG-1",
  code: "A-F04-Z01",
  qrValue: "QR:zone-a",
  buildingId: "building-a",
  buildingName: "Main storage",
  buildingCode: "A",
  floorNumber: 4,
  status: "ACTIVE",
  widthMm: 2000,
  depthMm: 2000,
  heightMm: 3000,
  positions: [
    {
      id: "pos-a",
      label: "Bay 1",
      code: "POS-1",
      status: "ACTIVE",
      xMm: 2000,
      yMm: 1000,
      zMm: 0,
    },
  ],
  placements: [
    {
      id: "p-a",
      code: "STOCK-1",
      status: "STORED",
      xMm: 100,
      yMm: 200,
      zMm: 0,
      rotation: 90,
    },
  ],
};
const renderPage = () =>
  renderWithIntl(<StorageLocationCatalogue warehouseId="warehouse-a" />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(
    {},
    "",
    "/en/master-data/storage-layouts/locations",
  );
  mock.ok = true;
  mock.scannedTickets.mockReset();
  mock.userId = "user";
  mock.orgId = "org";
  mock.options = null;
  mock.rows = [
    row,
    {
      ...row,
      zoneId: "zone-b",
      label: "Raw materials",
      code: "B-F01-Z01",
      buildingId: "building-b",
      buildingName: "Annex",
      buildingCode: "B",
      floorNumber: 1,
      status: "DRAFT",
      positions: [],
      placements: [],
    },
  ];
});
it("does not carry one member's search over to the next member", () => {
  const view = renderPage();
  const search = () =>
    screen.getByRole("textbox", { name: "Search locations" });
  fireEvent.change(search(), { target: { value: "Annex" } });
  expect(search()).toHaveValue("Annex");

  mock.userId = "another-user";
  view.rerender(<StorageLocationCatalogue warehouseId="warehouse-a" />);
  expect(search()).toHaveValue("");
});
it("links a location without positions to its spot on the map", () => {
  mock.rows = [{ ...row, positions: [] }];
  renderPage();
  expect(screen.getByRole("link", { name: "FG-1" })).toHaveAttribute(
    "href",
    "/storage-map?building=building-a&at=spot&id=locationa",
  );
});
it("lists every location with its QR code and a link to the map", async () => {
  const { container } = renderPage();
  const results = screen.getByRole("table", { name: "All storage locations" });
  expect(results).toBeVisible();
  const firstRow = within(results).getByRole("row", { name: /FG-1/ });
  expect(within(firstRow).getAllByRole("cell")).toHaveLength(5);
  // Explicit roles keep table semantics while narrow containers stack rows.
  expect(results).toHaveAttribute("role", "table");
  expect(firstRow).toHaveAttribute("role", "row");
  expect(firstRow).toHaveClass("grid", "@3xl:table-row");
  expect(within(results).getAllByRole("rowgroup")).toHaveLength(2);
  expect(within(results).getAllByRole("columnheader")).toHaveLength(5);
  for (const cell of within(firstRow).getAllByRole("cell"))
    expect(cell).not.toHaveClass("whitespace-nowrap");
  expect(within(firstRow).getByText("Main storage")).toBeVisible();
  expect(within(firstRow).getByText("2 × 2 × 3 m")).toBeVisible();
  // Its positions are the spots of the map, so it opens the building.
  const onMap = "/storage-map?building=building-a";
  expect(screen.getByRole("link", { name: "FG-1" })).toHaveAttribute(
    "href",
    onMap,
  );
  expect(
    screen.getByRole("link", { name: "Show FG-1 on the map" }),
  ).toHaveAttribute("href", onMap);
  // The map draws active buildings only, so a draft one offers no link to it.
  expect(screen.getByText("Raw materials")).toBeVisible();
  expect(screen.queryByRole("link", { name: /Raw materials/ })).toBeNull();
  // Building status is whole-building and read-only in a location row.
  expect(screen.queryByRole("switch")).toBeNull();
  expect(
    screen.getByRole("columnheader", { name: "Building status" }),
  ).toBeVisible();
  fireEvent.click(within(firstRow).getByText(/Sublocations \/ occupancy/));
  await waitFor(() =>
    expect(screen.getByText(/STOCK-1.*90°.*Stored/)).toBeVisible(),
  );
  expect((await axe(container)).violations).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "QR FG-1" }));
  expect(
    within(screen.getByRole("dialog")).getByText("A-F04-Z01"),
  ).toBeVisible();
});
it("expands and closes scanned tickets inside one location row", async () => {
  mock.scannedTickets.mockReturnValue({
    ok: true,
    value: {
      status: "ready",
      isDone: true,
      items: [
        {
          id: "ticket",
          factoryOrder: "FO-001",
          partName: "Finished tray",
          quantity: 80,
        },
      ],
    },
  });
  renderPage();
  const entry = within(screen.getByRole("row", { name: /FG-1/ }));
  const disclosure = entry.getByText(/Sublocations \/ occupancy/);
  const before = window.location.href;
  expect(mock.scannedTickets).not.toHaveBeenCalled();
  fireEvent.click(disclosure);
  expect(await entry.findByText("Finished tray")).toBeVisible();
  expect(mock.scannedTickets).toHaveBeenCalledWith({
    warehouseId: "warehouse-a",
    locationId: "locationa",
    filter: "MAPPED",
    pageSize: 3,
    progressive: true,
  });
  fireEvent.click(disclosure);
  await waitFor(() => expect(entry.queryByText("Finished tray")).toBeNull());
  expect(window.location.href).toBe(before);
});

it.each([
  ["en", "QR FG-1", "Location QR", "QR Raw materials"],
  ["th", "QR FG-1", "QR จุดจัดเก็บ", "QR Raw materials"],
] as const)(
  "shows an equal %s location name and code once in its row and QR title while keeping distinct names",
  (locale, sameQr, genericTitle, distinctQr) => {
    // Imported records often use the code as the name.
    mock.rows = [{ ...row, code: "FG-1" }, { ...(mock.rows[1] as typeof row) }];
    renderWithIntl(<StorageLocationCatalogue warehouseId="warehouse-a" />, {
      locale,
      workspace: false,
      preserveProviders: true,
    });
    const cell = (name: string) => screen.getAllByText(name)[0]!.closest("td")!;
    expect(within(cell("FG-1")).getAllByText("FG-1")).toHaveLength(1);
    expect(within(cell("Raw materials")).getByText("B-F01-Z01")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: sameQr }));
    let dialog = screen.getByRole("dialog", { name: genericTitle });
    // The caption keeps the human-readable code beneath the QR.
    expect(within(dialog).getAllByText("FG-1")).toHaveLength(1);
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: distinctQr }));
    dialog = screen.getByRole("dialog", { name: "Raw materials · QR" });
    expect(within(dialog).getByText("B-F01-Z01")).toBeVisible();
  },
);

it("filters across buildings, floors, sublocations and statuses without trapping an empty result", async () => {
  renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "Search locations" }), {
    target: { value: "Bay 1" },
  });
  // The last rows stay, dimmed and inert, until the search settles.
  expect(screen.getByTestId("location-catalogue-rows")).toHaveAttribute(
    "inert",
  );
  await waitFor(() =>
    expect(screen.queryByText("Raw materials")).not.toBeInTheDocument(),
  );
  expect(screen.getByTestId("location-catalogue-rows")).not.toHaveAttribute(
    "inert",
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Search locations" }), {
    target: { value: "missing" },
  });
  await waitFor(() =>
    expect(screen.getByText("No matching locations")).toBeVisible(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  await chooseOption("Building", "B · Annex");
  await waitFor(() => expect(screen.getByText("Raw materials")).toBeVisible());
  expect(screen.queryByRole("link", { name: "FG-1" })).not.toBeInTheDocument();
});
it("restores the search after a refresh", async () => {
  const first = renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "Search locations" }), {
    target: { value: "Annex" },
  });
  first.unmount();
  renderPage();
  expect(screen.getByRole("textbox", { name: "Search locations" })).toHaveValue(
    "Annex",
  );
  await waitFor(() => expect(screen.getByText("Raw materials")).toBeVisible());
});
it("says when the warehouse has no locations yet", () => {
  mock.rows = [];
  renderPage();
  expect(screen.getByText(/No locations yet/)).toBeVisible();
});
it("shows read failure without reporting an empty warehouse", () => {
  mock.ok = false;
  renderPage();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Locations could not be loaded",
  );
  expect(screen.queryByText(/No locations yet/)).not.toBeInTheDocument();
});

it("distinguishes both move holds while displaying one pallet and the union footprint", async () => {
  mock.rows = [
    {
      ...row,
      palletCount: 1,
      occupiedFootprintAreaSqMm: 1_800_000,
      placements: [
        { ...row.placements[0]!, moveRole: "SOURCE", moveState: "IN_TRANSIT" },
        {
          ...row.placements[0]!,
          id: "target",
          code: "STOCK-2",
          status: "RESERVED",
          moveRole: "TARGET",
          moveState: "IN_TRANSIT",
        },
      ],
    },
  ];
  renderPage();
  const summary = screen.getByText(/Sublocations \/ occupancy/);
  fireEvent.click(summary);
  await waitFor(() => expect(summary).toHaveTextContent("(1 / 1)"));
  expect(
    screen.getByText(/STOCK-1.*Last confirmed position · moving/),
  ).toBeVisible();
  expect(screen.getByText(/STOCK-2.*Move destination reserved/)).toBeVisible();
  expect(
    screen.getByText("Occupied and reserved footprint: 1.8 m²"),
  ).toBeVisible();
});

it("clears individual location conditions and all filters without clearing the search", async () => {
  window.history.replaceState(
    {},
    "",
    "/en/master-data/storage-layouts/locations?other=keep#records",
  );
  renderPage();
  const search = screen.getByRole("textbox", { name: "Search locations" });
  fireEvent.change(search, { target: { value: "Bay 1" } });
  fireEvent.click(screen.getByRole("radio", { name: "Active" }));
  await chooseOption("Building", "A · Main storage");
  await chooseOption("Floor", "4");
  fireEvent.click(screen.getByRole("button", { name: "Clear Building" }));
  expect(screen.getByRole("combobox", { name: "Building" })).toHaveFocus();
  const prefs = () =>
    JSON.parse(new URLSearchParams(window.location.search).get("locations")!);
  expect(prefs()).toMatchObject({
    search: "Bay 1",
    status: "ACTIVE",
    building: "ALL",
    floor: "4",
  });
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(screen.getByRole("radio", { name: "All statuses" })).toHaveFocus();
  expect(prefs()).toMatchObject({
    search: "Bay 1",
    status: "ALL",
    building: "ALL",
    floor: "ALL",
  });
  expect(search).toHaveValue("Bay 1");
  expect(window.location.hash).toBe("#records");
  expect(new URLSearchParams(window.location.search).get("other")).toBe("keep");
  await act(async () => {
    const pop = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    window.history.back();
    await pop;
  });
  expect(prefs()).toMatchObject({
    status: "ACTIVE",
    floor: "4",
    search: "Bay 1",
  });
});

it("searches accumulated building and floor choices while preserving the selected filter", () => {
  mock.options = [
    Array.from({ length: 11 }, (_, i) => ({
      buildingId: `building-${i}`,
      buildingCode: `A${i}`,
      buildingName: `Warehouse ${i}`,
      floorCount: 14,
    })),
    [
      {
        buildingId: "late",
        buildingCode: "ZZ",
        buildingName: "Annex",
        floorCount: 1,
      },
    ],
  ];
  renderPage();
  const buildingFilter = screen.getByLabelText("Building", {
    selector: "summary",
  });
  fireEvent.click(buildingFilter);
  const lookup = screen.getByRole("textbox", { name: "Search Building" });
  fireEvent.change(lookup, { target: { value: "not-found" } });
  expect(
    screen.getByText("No matching choices. Try a different search."),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Load more building choices" }),
  );
  fireEvent.change(lookup, { target: { value: "zz" } });
  fireEvent.click(screen.getByRole("radio", { name: "ZZ · Annex" }));
  fireEvent.change(lookup, { target: { value: "A4" } });
  expect(screen.getByRole("radio", { name: "ZZ · Annex" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "A4 · Warehouse 4" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Clear Building" }));
  fireEvent.click(screen.getByLabelText("Floor", { selector: "summary" }));
  const floorSearch = screen.getByRole("textbox", { name: "Search Floor" });
  fireEvent.change(floorSearch, { target: { value: "14" } });
  expect(screen.getByRole("radio", { name: "14" })).toBeVisible();
  expect(screen.queryByRole("radio", { name: "13" })).toBeNull();
});

it("opens Locations directly with occupancy counts", async () => {
  window.history.replaceState(
    {},
    "",
    "/en/master-data/storage-layouts/locations?retained=1#catalogue",
  );
  mock.rows = [
    row,
    {
      ...row,
      zoneId: "zone-b",
      label: "Reserved bay",
      storedUnits: 0,
      reservedUnits: 2,
    },
  ];
  renderWithIntl(<StorageLocationCatalogue warehouseId="warehouse-a" />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  expect(
    screen.getByRole("table", { name: "All storage locations" }),
  ).toBeVisible();
  expect(screen.getByText("1 stored unit · 0 reserved units")).toBeVisible();
  expect(screen.getByText("0 stored units · 2 reserved units")).toBeVisible();
  fireEvent.click(screen.getByRole("radio", { name: "Reserved only" }));
  expect(screen.queryByRole("link", { name: "FG-1" })).toBeNull();
  expect(screen.getByRole("link", { name: "Reserved bay" })).toBeVisible();
  expect(new URLSearchParams(window.location.search).get("retained")).toBe("1");
  expect(window.location.hash).toBe("#catalogue");
});

it("consumes the shared location lookup and restores its filters on native Back", async () => {
  const origin =
    "/en/master-data/storage-layouts/locations?retained=1#catalogue";
  window.history.replaceState({ appNavigationIndex: 0 }, "", origin);
  const stop = trackAppHistory();
  try {
    mock.scannedTickets.mockReturnValue({
      ok: true,
      value: {
        status: "ready",
        isDone: true,
        items: [
          {
            id: "ticket",
            factoryOrder: "FO-001",
            partName: "Finished tray",
            quantity: 80,
          },
        ],
      },
    });
    renderWithIntl(<StorageLocationCatalogue warehouseId="warehouse-a" />, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    const trigger = screen.getByRole("button", { name: "Find location" });
    fireEvent.click(trigger);
    let dialog = await screen.findByRole("dialog", { name: "Find location" });
    expect(
      within(dialog).getByRole("button", { name: "Scan code" }),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Photo AI" }),
    ).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Find location" }),
      ).toBeNull(),
    );
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe(origin),
    );

    fireEvent.click(trigger);
    dialog = await screen.findByRole("dialog", { name: "Find location" });
    fireEvent.click(
      await within(dialog).findByRole("button", { name: /A-F04-Z01/ }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Find location" }),
      ).toBeNull(),
    );
    expect(
      screen.getByRole("textbox", { name: "Search locations" }),
    ).toHaveValue("A-F04-Z01");
    const region = screen.getByRole("region", {
      name: "Scanned finished goods",
    });
    expect(within(region).getByText("Finished tray")).toBeVisible();
    expect(
      within(region).getByText("FO-001 · Ticket quantity 80"),
    ).toBeVisible();
    const link = screen.getByRole<HTMLAnchorElement>("link", {
      name: "View storage units",
    });
    expect(
      JSON.parse(new URL(link.href).searchParams.get("fg")!),
    ).toMatchObject({
      tab: "pallets",
      location: { locationId: "locationa", code: "A-F04-Z01" },
    });

    await act(async () => {
      const pop = new Promise<void>((resolve) =>
        window.addEventListener("popstate", () => resolve(), { once: true }),
      );
      window.history.back();
      await pop;
    });
    expect(screen.queryByRole("dialog", { name: "Find location" })).toBeNull();
    expect(
      screen.getByRole("textbox", { name: "Search locations" }),
    ).toHaveValue("");
    expect(
      screen.queryByRole("region", { name: "Scanned finished goods" }),
    ).toBeNull();
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe(origin);
  } finally {
    stop();
  }
});

it.each(["en", "th"] as const)(
  "a filtered mismatch offers Clear filters that keeps the search and lands on it (%s)",
  async (locale) => {
    const text = messagesFor(locale).StorageLayouts;
    const th = locale === "th";
    window.history.replaceState(
      {},
      "",
      `/${locale}/master-data/storage-layouts/locations?other=keep#records`,
    );
    renderWithIntl(<StorageLocationCatalogue warehouseId="warehouse-a" />, {
      locale,
      workspace: false,
      preserveProviders: true,
    });
    // Draft and floor 4 never meet, so only the conditions empty the list.
    fireEvent.click(screen.getByRole("radio", { name: text.draft }));
    await chooseOption(th ? "ชั้น" : "Floor", "4");
    const search = screen.getByRole("textbox", {
      name: th ? "ค้นหาจุดจัดเก็บ" : "Search locations",
    });
    fireEvent.change(search, { target: { value: "F0" } });
    const empty = th ? "ไม่พบจุดจัดเก็บที่ตรงกัน" : "No matching locations";
    await waitFor(() => expect(screen.getByText(empty)).toBeVisible());
    // The toolbar's collective clear and this recovery share one name.
    const clears = screen.getAllByRole("button", { name: text.clearFilters });
    fireEvent.click(clears.at(-1)!);
    expect(search).toHaveFocus();
    expect(search).toHaveValue("F0");
    expect(screen.getByRole("radio", { name: text.allStatuses })).toBeChecked();
    expect(
      JSON.parse(new URLSearchParams(window.location.search).get("locations")!),
    ).toMatchObject({
      search: "F0",
      status: "ALL",
      floor: "ALL",
    });
    expect(new URLSearchParams(window.location.search).get("other")).toBe(
      "keep",
    );
    expect(window.location.hash).toBe("#records");
    await waitFor(() => expect(screen.queryByText(empty)).toBeNull());
    expect(
      screen.queryByRole("button", { name: text.clearFilters }),
    ).toBeNull();
  },
);

it("returns focus to the location lookup after the picked location is cleared", async () => {
  renderWithIntl(<StorageLocationCatalogue warehouseId="warehouse-a" />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  const trigger = screen.getByRole("button", { name: "Find location" });
  fireEvent.click(trigger);
  const dialog = await screen.findByRole("dialog", { name: "Find location" });
  fireEvent.click(
    await within(dialog).findByRole("button", { name: /A-F04-Z01/ }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Find location" })).toBeNull(),
  );
  // A keyboard or touch press focuses the chip's clear before it leaves.
  const clear = screen.getByRole("button", { name: "Clear location filter" });
  clear.focus();
  fireEvent.click(clear);
  expect(
    screen.queryByRole("button", { name: "Clear location filter" }),
  ).toBeNull();
  expect(screen.getByRole("textbox", { name: "Search locations" })).toHaveValue(
    "",
  );
  expect(trigger).toHaveFocus();
});

it("clears a restored lookup's obsolete code when recovering from no matching locations", async () => {
  const locations = JSON.stringify({
    search: "OLD-LOCATION",
    selection: { code: "OLD-LOCATION", locationId: "locationa" },
    status: "ALL",
    floor: "ALL",
    building: "ALL",
  });
  window.history.replaceState(
    {},
    "",
    `/en/master-data/storage-layouts/locations?locations=${encodeURIComponent(locations)}`,
  );
  renderWithIntl(<StorageLocationCatalogue warehouseId="warehouse-a" />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });

  const empty = await screen.findByText("No matching locations");
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  const search = screen.getByRole("textbox", { name: "Search locations" });
  expect(search).toHaveValue("");
  expect(search).toHaveFocus();
  expect(
    screen.queryByRole("button", { name: "Clear location filter" }),
  ).toBeNull();
  await waitFor(() => expect(empty).not.toBeInTheDocument());
});
