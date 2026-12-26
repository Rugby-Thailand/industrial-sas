import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { sameVisit } from "./data/lastVisit";
import { StorageMapScreen } from "./StorageMapScreen";

const address = vi.hoisted(() => ({
  buildingId: null as string | null,
  warehouseId: "w1",
  open: vi.fn(),
}));
vi.mock("./desk/useDeskPage", () => ({
  useDeskPage: () => ({
    page: { at: "todo" },
    buildingId: address.buildingId,
    open: address.open,
  }),
}));
vi.mock("./desk/pageGroups", () => ({
  groupOf: () => "work",
  loadGroup: async () => {},
}));
vi.mock("./desk/DeskLayout", () => ({ DeskLayout: () => null }));
vi.mock("./data/AskAhead", () => ({
  AskAhead: ({
    buildingId,
    parts = [],
  }: {
    readonly buildingId: string;
    readonly parts?: readonly (readonly string[])[];
  }) => <p>Asked for {[buildingId, ...parts.flat()].join(" ")}</p>,
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { readonly children: (id: string) => unknown }) =>
    children(address.warehouseId),
}));
const workspace = vi.hoisted(() => ({
  organization: undefined,
  warehouses: [{ id: "w1" }, { id: "w2" }],
  selectWarehouse: vi.fn(),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => workspace,
}));
const answers = vi.hoisted(() => ({ buildings: undefined as unknown }));
vi.mock("@/lib/convex/react", () => ({ useQuery: () => answers.buildings }));
const board = vi.hoisted(() => ({ state: { kind: "loading" } as object }));
vi.mock("./data/useBoard", () => ({ useBoard: () => board.state }));
vi.mock("./desk/DeskContext", () => ({ DeskProvider: () => null }));
vi.mock("@/hooks/useBusinessClock", () => ({
  useBusinessDate: () => "2026-12-25",
}));
vi.mock("@/i18n/navigation", () => ({ usePathname: () => "/storage-map" }));

beforeEach(() => {
  address.buildingId = null;
  address.warehouseId = "w1";
  address.open.mockReset();
  // The list of buildings is still on its way.
  answers.buildings = undefined;
  board.state = { kind: "loading" };
  window.localStorage.clear();
  window.history.replaceState(null, "", "/en/storage-map");
  workspace.selectWarehouse.mockReset();
});

it("waits for the list of buildings on the first visit", () => {
  const { rerender } = renderWithIntl(<StorageMapScreen />, {
    preserveProviders: true,
  });
  expect(screen.queryByText(/^Asked for/)).toBeNull();
  answers.buildings = { ok: true, value: [{ id: "b1", planned: true }] };
  rerender(<StorageMapScreen />);
  expect(screen.getByText("Asked for b1")).toBeVisible();
});

const LAST = "storage-map:last:w1";
const visited = (visit: unknown) =>
  window.localStorage.setItem(LAST, JSON.stringify(visit));

it("asks for the building of the last visit with its stock", () => {
  visited({ buildingId: "b1", parts: [["z1", "z2"], ["z3"]] });
  const { unmount } = renderWithIntl(<StorageMapScreen />);
  expect(screen.getByText("Asked for b1 z1 z2 z3")).toBeVisible();
  unmount();
  // The address names another one, whose areas nobody knows yet.
  address.buildingId = "b2";
  renderWithIntl(<StorageMapScreen />);
  expect(screen.getByText("Asked for b2")).toBeVisible();
});

it("asks for the areas of the new layout once it is here", () => {
  visited({ buildingId: "b1", parts: [["old"]] });
  answers.buildings = { ok: true, value: [{ id: "b1", planned: true }] };
  board.state = {
    kind: "ready",
    board: { layout: { id: "b1", places: [{ zoneId: "z1" }] } },
  };
  renderWithIntl(<StorageMapScreen />);
  expect(screen.getByText("Asked for b1 z1")).toBeVisible();
  expect(screen.queryByText(/old/)).toBeNull();
  expect(JSON.parse(window.localStorage.getItem(LAST)!)).toEqual({
    buildingId: "b1",
    parts: [["z1"]],
  });
});

it.each([
  ["text", "b1"],
  ["a building that is no text", { buildingId: 1, parts: [] }],
  ["nothing", null],
])("starts anew when %s was saved", (_, saved) => {
  visited(saved);
  renderWithIntl(<StorageMapScreen />);
  expect(screen.queryByText(/^Asked for/)).toBeNull();
});

it("leaves out areas that it cannot read", () => {
  visited({ buildingId: "b1", parts: [["z1"], [2]] });
  renderWithIntl(<StorageMapScreen />);
  expect(screen.getByText("Asked for b1")).toBeVisible();
});

it("replaces the address with the new warehouse's building when switching", () => {
  address.buildingId = "b1";
  address.open.mockImplementation(
    (_page: unknown, options?: { readonly buildingId?: string }) => {
      if (options?.buildingId !== undefined)
        address.buildingId = options.buildingId;
    },
  );
  answers.buildings = {
    ok: true,
    value: [{ id: "b1", name: "B1", planned: true }],
  };
  const { rerender } = renderWithIntl(<StorageMapScreen />, {
    preserveProviders: true,
  });
  expect(address.open).not.toHaveBeenCalled();

  address.warehouseId = "w2";
  answers.buildings = {
    ok: true,
    value: [{ id: "b2", name: "B2", planned: true }],
  };
  rerender(<StorageMapScreen />);
  expect(address.open).toHaveBeenCalledWith(
    { at: "todo" },
    { replace: true, buildingId: "b2" },
  );
  expect(screen.queryByText("Asked for b1")).toBeNull();
  expect(screen.getAllByText("Asked for b2").length).toBeGreaterThan(0);
});

it("opens the warehouse that a link names", () => {
  window.history.replaceState(null, "", "/en/storage-map?warehouseId=w2");
  window.localStorage.setItem(
    "storage-map:last:w2",
    JSON.stringify({ buildingId: "b2", parts: [] }),
  );
  renderWithIntl(<StorageMapScreen />);
  expect(screen.getByText("Asked for b2")).toBeVisible();
  // The rest of the app follows.
  expect(workspace.selectWarehouse).toHaveBeenCalledWith("w2");
});

it("stays in the open warehouse when a link names one the user may not open", () => {
  window.history.replaceState(null, "", "/en/storage-map?warehouseId=w9");
  visited({ buildingId: "b1", parts: [] });
  renderWithIntl(<StorageMapScreen />);
  expect(screen.getByText("Asked for b1")).toBeVisible();
  expect(workspace.selectWarehouse).not.toHaveBeenCalled();
});

it("offers another building when the open one disappears", () => {
  answers.buildings = {
    ok: true,
    value: [
      { id: "b1", name: "B1", planned: true },
      { id: "b2", name: "B2", planned: true },
    ],
  };
  board.state = { kind: "missing" };
  renderWithIntl(<StorageMapScreen />);
  fireEvent.click(screen.getByRole("button", { name: /B2/ }));
  expect(address.open).toHaveBeenCalledWith(
    { at: "todo" },
    { replace: true, buildingId: "b2" },
  );
});

it("distinguishes part boundaries in sameVisit", () => {
  expect(
    sameVisit(
      { buildingId: "b1", parts: [["z1", "z2"], ["z3"]] },
      { buildingId: "b1", parts: [["z1"], ["z2", "z3"]] },
    ),
  ).toBe(false);
});
