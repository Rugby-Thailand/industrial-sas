import type * as NextNavigation from "next/navigation";
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof NextNavigation>()),
  usePathname: () => window.location.pathname,
}));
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
  manage: true,
  rows: [] as unknown[],
  ok: true,
  userId: "user",
  orgId: "org",
  detailCalls: [] as unknown[],
  overrideDetail: false,
  detailResponse: undefined as unknown,
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ userId: mock.userId, orgId: mock.orgId }),
}));
vi.mock("convex/react", () => ({
  useMutation: () => vi.fn(),
  useQuery: (
    ref: Parameters<typeof getFunctionName>[0],
    args: Record<string, unknown> | "skip",
  ) => {
    const name = getFunctionName(ref);
    if (name.endsWith(":detail")) mock.detailCalls.push(args);
    if (args === "skip") return undefined;
    const rows = mock.rows as (typeof row)[];
    if (name.endsWith(":detail") && mock.overrideDetail)
      return mock.detailResponse;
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
          page: rows.map((row) => ({ ...row, floorCount: row.floorNumber })),
          isDone: true,
          continueCursor: "",
        },
      };
    const page = rows.filter(
      (row) =>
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
    navigationPermissions: mock.manage
      ? ["masterData.storageLayout.manage"]
      : [],
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { messagesFor } from "@/i18n/messages";
import { chooseOption } from "@tests/fixtures/select-control";
import { StorageLocationCatalogue } from "./StorageLocationCatalogue";
const row = {
  warehouseId: "warehouse-a",
  zoneId: "zone-a",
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
  renderWithIntl(
    <StorageLocationCatalogue warehouseId="warehouse-a">
      {() => <p>Building cards</p>}
    </StorageLocationCatalogue>,
    { locale: "en", workspace: false, preserveProviders: true },
  );
beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, "", "/en/master-data/storage-layouts");
  mock.detailCalls = [];
  mock.overrideDetail = false;
  mock.detailResponse = undefined;
  mock.manage = true;
  mock.ok = true;
  mock.userId = "user";
  mock.orgId = "org";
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
it("records view changes and restores the previous view with browser Back", async () => {
  window.history.replaceState(
    { retained: true },
    "",
    "/en/master-data/storage-layouts?other=keep#records",
  );
  renderPage();
  const before = window.location.href;
  const length = window.history.length;
  fireEvent.click(screen.getByRole("button", { name: "All locations" }));
  expect(window.history.length).toBe(length + 1);
  expect(window.location.href).not.toBe(before);
  expect(new URLSearchParams(window.location.search).get("other")).toBe("keep");
  expect(window.location.hash).toBe("#records");
  await act(async () => {
    window.history.back();
    await new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
  });
  expect(screen.getByText("Building cards")).toBeVisible();
  expect(window.history.state).toMatchObject({ retained: true });
  await act(async () => {
    const traversed = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    window.history.forward();
    await traversed;
  });
  expect(
    screen.getByRole("table", { name: "All storage locations" }),
  ).toBeVisible();
});
it("does not retain one actor's view preferences after an actor switch", async () => {
  const view = renderPage();
  fireEvent.click(screen.getByRole("button", { name: "All locations" }));
  expect(
    screen.getByRole("table", { name: "All storage locations" }),
  ).toBeVisible();

  mock.userId = "another-user";
  view.rerender(
    <StorageLocationCatalogue warehouseId="warehouse-a">
      {() => <p>Building cards</p>}
    </StorageLocationCatalogue>,
  );
  expect(
    screen.queryByRole("table", { name: "All storage locations" }),
  ).toBeNull();
  expect(screen.getByText("Building cards")).toBeVisible();
});
it("switches to all locations, opens coordinates and QR, and exposes exact planner links", async () => {
  const { container } = renderPage();
  fireEvent.click(screen.getByRole("button", { name: "All locations" }));
  expect(
    screen.getByRole("table", { name: "All storage locations" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "FG-1" })).toHaveAttribute(
    "href",
    "/master-data/storage-layouts/building-a?floor=4#storage-zone-zone-a",
  );
  // Open inspects; only the explicit Edit action carries editing intent.
  expect(
    screen.getByRole("link", { name: "View A-F04-Z01 · FG-1 on its floor" }),
  ).toHaveAttribute(
    "href",
    "/master-data/storage-layouts/building-a?floor=4#storage-zone-zone-a",
  );
  expect(
    screen.getByRole("link", { name: "Edit A-F04-Z01 · FG-1" }),
  ).toHaveAttribute(
    "href",
    expect.stringContaining("?floor=4&editing=1&editZone=zone-a"),
  );
  // Building status is whole-building and read-only in a location row.
  expect(screen.queryByRole("switch")).toBeNull();
  expect(
    screen.getByRole("columnheader", { name: "Building status" }),
  ).toBeVisible();
  fireEvent.click(screen.getAllByText(/View sublocations and pallets/)[0]!);
  await waitFor(() =>
    expect(screen.getByText(/STOCK-1.*90°.*Stored/)).toBeVisible(),
  );
  expect((await axe(container)).violations).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "QR A-F04-Z01 · FG-1" }));
  expect(
    within(screen.getByRole("dialog")).getByText("A-F04-Z01"),
  ).toBeVisible();
});
it.each([
  [
    "en",
    "All locations",
    "QR FG-1",
    "Location QR",
    "QR B-F01-Z01 · Raw materials",
  ],
  [
    "th",
    "จุดจัดเก็บทั้งหมด",
    "QR FG-1",
    "QR จุดจัดเก็บ",
    "QR B-F01-Z01 · Raw materials",
  ],
] as const)(
  "shows an equal %s location name and code once in its row and QR title while keeping distinct names",
  (locale, view, sameQr, genericTitle, distinctQr) => {
    // Imported records often use the code as the name.
    mock.rows = [{ ...row, code: "FG-1" }, { ...(mock.rows[1] as typeof row) }];
    renderWithIntl(
      <StorageLocationCatalogue warehouseId="warehouse-a">
        {() => <p>Building cards</p>}
      </StorageLocationCatalogue>,
      { locale, workspace: false, preserveProviders: true },
    );
    fireEvent.click(screen.getByRole("button", { name: view }));
    const cell = (name: string) =>
      screen.getByRole("link", { name }).closest("td")!;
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
it("offers one New building action beside the all-locations search", () => {
  renderPage();
  // The building cards view supplies its own action through its filters.
  expect(screen.queryByRole("link", { name: "New building" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "All locations" }));
  const actions = screen.getAllByRole("link", { name: "New building" });
  expect(actions).toHaveLength(1);
  expect(actions[0]).toHaveAttribute(
    "href",
    "/master-data/storage-layouts/new",
  );
  expect(actions[0]).toHaveTextContent("Building");
  const search = screen.getByRole("textbox", { name: "Search locations" });
  expect(search.parentElement?.nextElementSibling).toBe(actions[0]);
});

it("filters across buildings, floors, sublocations and statuses without trapping an empty result", async () => {
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "All locations" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Search locations" }), {
    target: { value: "Bay 1" },
  });
  expect(
    screen.queryByRole("link", { name: "Raw materials" }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "Search locations" }), {
    target: { value: "missing" },
  });
  await waitFor(() =>
    expect(screen.getByText("No matching locations")).toBeVisible(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  fireEvent.click(screen.getByTestId("location-secondary-filters"));
  await chooseOption("Building", "B · Annex");
  await waitFor(() =>
    expect(screen.getByRole("link", { name: "Raw materials" })).toBeVisible(),
  );
  expect(screen.queryByRole("link", { name: "FG-1" })).not.toBeInTheDocument();
});
it("restores view and filters after refresh and hides edit actions for readers", async () => {
  const first = renderPage();
  fireEvent.click(screen.getByRole("button", { name: "All locations" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Search locations" }), {
    target: { value: "Annex" },
  });
  first.unmount();
  mock.manage = false;
  renderPage();
  expect(screen.getByRole("textbox", { name: "Search locations" })).toHaveValue(
    "Annex",
  );
  await waitFor(() =>
    expect(screen.getByRole("link", { name: "Raw materials" })).toBeVisible(),
  );
  expect(
    screen.queryByRole("link", { name: "Edit B-F01-Z01 · Raw materials" }),
  ).not.toBeInTheDocument();
});
it("shows an honest empty state and retains view controls", async () => {
  mock.rows = [];
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "All locations" }));
  expect(screen.getByText(/No locations yet/)).toBeVisible();
  expect(
    screen.getByText("No locations are waiting for measurements."),
  ).toBeVisible();
  expect(
    screen.queryByRole("navigation", {
      name: "Registered location pagination",
    }),
  ).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Search locations" }), {
    target: { value: "NO-MATCH" },
  });
  await waitFor(() =>
    expect(screen.getByText(/No registered locations match/)).toBeVisible(),
  );
  expect(
    screen.queryByText("No locations are waiting for measurements."),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Buildings" }));
  expect(screen.getByText("Building cards")).toBeVisible();
});
it("shows read failure without reporting an empty warehouse", () => {
  mock.ok = false;
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "All locations" }));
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
  fireEvent.click(screen.getByRole("button", { name: "All locations" }));
  const summary = screen.getByText(/View sublocations and pallets/);
  fireEvent.click(summary);
  await waitFor(() =>
    expect(summary).toHaveTextContent("Sublocations: 1 · Pallets: 1"),
  );
  expect(
    screen.getByText(/STOCK-1.*Last confirmed position · moving/),
  ).toBeVisible();
  expect(screen.getByText(/STOCK-2.*Move destination reserved/)).toBeVisible();
  expect(
    screen.getByText("Occupied and reserved footprint: 1.8 m²"),
  ).toBeVisible();
});

it("opens and closes secondary filters in place while native Back restores the prior criteria", async () => {
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "All locations" }));
  const toggle = screen.getByTestId("location-secondary-filters");
  const before = window.history.length;
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(toggle);
  expect(window.history.length).toBe(before);
  await chooseOption("Building", "B · Annex");
  await waitFor(() =>
    expect(
      screen.queryByRole("link", { name: "FG-1" }),
    ).not.toBeInTheDocument(),
  );
  const criteria = window.location.href;
  const filteredLength = window.history.length;
  fireEvent.click(toggle);
  expect(
    screen.queryByRole("combobox", { name: "Building" }),
  ).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(screen.getByRole("combobox", { name: "Building" })).toHaveTextContent(
    "B · Annex",
  );
  expect(window.history.length).toBe(filteredLength);
  expect(window.location.href).toBe(criteria);
  await act(async () => {
    const traversed = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    window.history.back();
    await traversed;
  });
  await waitFor(() =>
    expect(screen.getByRole("link", { name: "FG-1" })).toBeVisible(),
  );
  expect(screen.getByRole("combobox", { name: "Building" })).toHaveTextContent(
    "All buildings",
  );
});

it("announces settled empty location results once and omits first-page empty pagination", async () => {
  mock.rows = [];
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "All locations" }));
  const empty = screen.getByText(/No locations yet/).closest('[role="status"]');
  expect(empty).toBeVisible();
  expect(screen.queryByText(/locations on this page/)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("navigation", { name: "Pagination" }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "Search locations" }), {
    target: { value: "missing" },
  });
  await waitFor(() =>
    expect(screen.getByText("No matching locations")).toBeVisible(),
  );
  expect(screen.getByRole("button", { name: "Clear filters" })).toBeVisible();
  expect(
    screen.queryByRole("navigation", { name: "Pagination" }),
  ).not.toBeInTheDocument();
});

it.each(["en", "th"] as const)(
  "clears only catalogue search and restores input focus with retained criteria and native Back (%s)",
  async (locale) => {
    const intent = {
      view: "table",
      status: "ACTIVE",
      search: "missing",
      building: "building-a",
      floor: "4",
    };
    const origin = `/${locale}/master-data/storage-layouts?other=keep&locations=${encodeURIComponent(JSON.stringify(intent))}#results`;
    window.history.replaceState({}, "", origin);
    const expectedOrigin = window.location.href;
    renderWithIntl(
      <StorageLocationCatalogue warehouseId="warehouse-a">
        {() => <p>Building cards</p>}
      </StorageLocationCatalogue>,
      { locale, workspace: false, preserveProviders: true },
    );
    const search = screen.getByRole("textbox", {
      name: locale === "th" ? "ค้นหาจุดจัดเก็บ" : "Search locations",
    });
    const clear = screen.getByRole("button", {
      name: locale === "th" ? "ล้างการค้นหา" : "Clear search",
    });
    clear.focus();
    fireEvent.click(clear);
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(
      JSON.parse(new URLSearchParams(window.location.search).get("locations")!),
    ).toEqual({ ...intent, search: "" });
    expect(new URLSearchParams(window.location.search).get("other")).toBe(
      "keep",
    );
    expect(window.location.hash).toBe("#results");
    expect(
      screen.queryByText(
        locale === "th" ? "ไม่พบจุดจัดเก็บที่ตรงกัน" : "No matching locations",
      ),
    ).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "FG-1" })).toBeVisible(),
    );
    await act(async () => {
      const traversed = new Promise<void>((resolve) =>
        window.addEventListener("popstate", () => resolve(), { once: true }),
      );
      window.history.back();
      await traversed;
    });
    await waitFor(() => expect(window.location.href).toBe(expectedOrigin));
    expect(search).toHaveValue("missing");
  },
);

it.each(["en", "th"] as const)(
  "keeps one lazy detail owner and labels actual sublocations and unique reserved/stored pallets through loading and denial (%s)",
  async (locale) => {
    mock.overrideDetail = true;
    const children = () => (
      <StorageLocationCatalogue warehouseId="warehouse-a">
        {() => <p>Building cards</p>}
      </StorageLocationCatalogue>
    );
    const view = renderWithIntl(children(), {
      locale,
      workspace: false,
      preserveProviders: true,
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: locale === "th" ? "จุดจัดเก็บทั้งหมด" : "All locations",
      }),
    );
    expect(mock.detailCalls.every((args) => args === "skip")).toBe(true);
    const label =
      locale === "th"
        ? "ดูตำแหน่งย่อยและพาเลท"
        : "View sublocations and pallets";
    const summary = screen.getAllByText(label)[0]!;
    fireEvent.click(summary);
    await waitFor(() =>
      expect(mock.detailCalls).toContainEqual({
        warehouseId: "warehouse-a",
        zoneId: "zone-a",
      }),
    );
    const disclosure = summary.closest("details")!;
    expect(within(disclosure).getByRole("status")).toBeVisible();
    expect(summary).toHaveTextContent(label);
    mock.detailResponse = {
      ok: false,
      requestId: "detail-denied",
      denial: { kind: "AUTHORIZATION_DENIED", code: "AUTHORIZATION_DENIED" },
    };
    view.rerender(children());
    expect(within(disclosure).getByRole("alert")).toHaveTextContent(
      "detail-denied",
    );
    expect(summary).toHaveTextContent(label);
    mock.detailResponse = {
      ok: true,
      requestId: "detail",
      value: { ...row, palletCount: 2 },
    };
    view.rerender(children());
    expect(summary).toHaveTextContent(
      locale === "th"
        ? "ตำแหน่งย่อย: 1 · พาเลท: 2"
        : "Sublocations: 1 · Pallets: 2",
    );
    mock.detailResponse = {
      ok: true,
      requestId: "detail",
      value: { ...row, palletCount: undefined },
    };
    view.rerender(children());
    expect(summary).toHaveTextContent(
      locale === "th"
        ? "ตำแหน่งย่อย: 1 · พาเลท: —"
        : "Sublocations: 1 · Pallets: —",
    );
    expect(
      mock.detailCalls
        .filter((args) => args !== "skip")
        .every((args) => (args as { zoneId: string }).zoneId === "zone-a"),
    ).toBe(true);
    fireEvent.click(summary);
    await waitFor(() => expect(disclosure).not.toHaveAttribute("open"));
  },
);

it.each(["en", "th"] as const)(
  "distinguishes duplicate human names by full code in open edit and QR actions and shows one building hint (%s)",
  (locale) => {
    const name =
      locale === "th" ? "ช่องจัดเก็บชื่อเดียวกัน" : "Same storage name";
    mock.rows = [row, { ...row, zoneId: "zone-b", code: "B-F04-Z01" }].map(
      (r) => ({ ...r, label: name }),
    );
    renderWithIntl(
      <StorageLocationCatalogue warehouseId="warehouse-a">
        {() => <p>Building cards</p>}
      </StorageLocationCatalogue>,
      { locale, workspace: false, preserveProviders: true },
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: locale === "th" ? "จุดจัดเก็บทั้งหมด" : "All locations",
      }),
    );
    for (const code of [row.code, "B-F04-Z01"]) {
      const identity = `${code} · ${name}`;
      const links = screen
        .getAllByRole("link")
        .filter((a) => a.getAttribute("aria-label")?.includes(identity));
      expect(links).toHaveLength(2);
      for (const link of links)
        expect(link).toHaveAttribute("title", link.getAttribute("aria-label"));
      expect(
        screen.getByRole("button", { name: `QR ${identity}` }),
      ).toHaveAttribute("title", `QR ${identity}`);
    }
    const table = screen.getByRole("table", {
      name: locale === "th" ? "จุดจัดเก็บทั้งหมด" : "All storage locations",
    });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(within(table).getAllByRole("cell")).toHaveLength(10);
    expect(
      screen.getAllByText(
        messagesFor(locale).StorageLayouts.layoutActions.buildingStatusRowHint,
        { exact: true },
      ),
    ).toHaveLength(1);
  },
);
