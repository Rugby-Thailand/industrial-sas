import { screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { StorageMapScreen } from "./StorageMapScreen";

const address = vi.hoisted(() => ({ buildingId: null as string | null }));
vi.mock("./desk/useDeskPage", () => ({
  useDeskPage: () => ({ page: { at: "todo" }, buildingId: address.buildingId }),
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
    children("w1"),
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
  // The list of buildings is still on its way.
  answers.buildings = undefined;
  board.state = { kind: "loading" };
  window.localStorage.clear();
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
