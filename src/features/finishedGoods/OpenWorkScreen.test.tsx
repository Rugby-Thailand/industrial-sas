import { messagesFor } from "@/i18n/messages";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenWork } from "@/lib/convex/finishedGoodsApi";

const mocks = vi.hoisted(() => ({
  canManage: true,
  query: vi.fn<(name: string, args?: unknown) => unknown>(),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => {
  const actual = await importOriginal<typeof WorkspaceModule>();
  return {
    ...actual,
    useWorkspace: () => ({
      ...finishedGoodsWorkspace,
      navigationPermissions: mocks.canManage
        ? finishedGoodsWorkspace.navigationPermissions
        : ["masterData.storageLayout.read"],
    }),
  };
});
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : mocks.query(getFunctionName(ref), args),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (warehouseId: string) => ReactNode }) =>
    children("warehouse-a"),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/finished-goods/work",
}));

import {
  finishedGoodsWorkspace,
  queryDenied,
  querySuccess,
} from "@tests/fixtures/finished-goods-ui";
import { chooseOption } from "@tests/fixtures/select-control";
import { OpenWorkScreen, ageText } from "./OpenWorkScreen";

const NOW = Date.UTC(2026, 10, 28, 3, 0, 0);
const DAY = 86_400_000;
type Row = OpenWork["groups"]["reserved"][number];
const place = (
  role: "SOURCE" | "TARGET" | "RESERVED",
  building: "A" | "B",
  position: string,
) => ({
  role,
  buildingId: `building-${building}`,
  buildingCode: `BLDG-${building}`,
  floorId: `floor-${building}1`,
  floorNumber: 1,
  zoneLabel: `FG-${building}`,
  positionCode: position,
});
function row(overrides: Partial<Row> & Pick<Row, "key" | "state">): Row {
  return {
    palletId: overrides.key.split(":")[1]!,
    palletCode: "P-000001",
    quantity: 10,
    product: { _id: "product-a", sku: "FG-001", name: "Boxes" },
    since: NOW - DAY,
    owner: null,
    locations: [],
    ...overrides,
  } as Row;
}
const queue: OpenWork = {
  groups: {
    measure: [
      row({
        key: "unit:pallet-m",
        state: "AWAITING_MEASUREMENT",
        palletCode: "P-000010",
        since: NOW - 45 * 60_000,
      }),
    ],
    place: [
      row({
        key: "unit:pallet-s",
        state: "AWAITING_PLACEMENT",
        palletCode: "P-000011",
      }),
    ],
    reserved: [
      row({
        key: "move:move-r",
        state: "MOVE_RESERVED",
        palletId: "pallet-r",
        palletCode: "P-000012",
        moveId: "move-r",
        since: NOW - 3 * DAY,
        owner: { name: "Somchai", mine: false },
        locations: [
          place("SOURCE", "A", "POS-000001"),
          place("TARGET", "A", "POS-000002"),
        ],
      }),
      row({
        key: "unit:pallet-p",
        state: "RESERVED",
        palletCode: "P-000013",
        owner: { name: "Fixture A", mine: true },
        locations: [place("RESERVED", "B", "POS-000003")],
      }),
    ],
    moving: [],
    issue: [
      row({
        key: "move:move-i",
        state: "IN_TRANSIT",
        palletId: "pallet-i",
        palletCode: "P-000014",
        moveId: "move-i",
        issue: "Destination aisle blocked",
        owner: { name: "Fixture A", mine: true },
        locations: [
          place("SOURCE", "B", "POS-000004"),
          place("TARGET", "B", "POS-000005"),
        ],
      }),
    ],
  },
  limit: 50,
  truncated: {
    measure: false,
    place: true,
    reserved: false,
    moving: false,
    issue: false,
  },
} as OpenWork;
let current: unknown;
function renderWork(locale = "en") {
  const element = () => (
    <NextIntlClientProvider
      locale={locale}
      messages={messagesFor(locale)}
      timeZone="Asia/Bangkok"
    >
      <OpenWorkScreen />
    </NextIntlClientProvider>
  );
  const result = render(element());
  return { ...result, refresh: () => result.rerender(element()) };
}
const section = (name: RegExp) => screen.getByRole("region", { name });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  mocks.canManage = true;
  current = querySuccess(queue);
  mocks.query.mockReset().mockImplementation(() => current);
});
afterEach(() => vi.useRealTimers());

describe("open work queue", () => {
  it("resumes simple packing and measurement in their batch scanner, and measured placement in storage", () => {
    current = querySuccess({
      ...queue,
      groups: {
        ...queue.groups,
        measure: [{ ...queue.groups.measure[0]!, batchId: "batch-m" }],
        place: [
          {
            ...queue.groups.place[0]!,
            key: "unit:measured",
            palletId: "measured",
            palletCode: "P-MEASURED",
            batchId: "batch-s",
            sameSize: false,
            simplePacking: false,
          },
          {
            ...queue.groups.place[0]!,
            key: "unit:simple",
            palletId: "simple",
            palletCode: "P-SIMPLE",
            batchId: "batch-s",
            sameSize: false,
            simplePacking: true,
          },
        ],
      },
    });
    renderWork();
    expect(screen.getByText("P-MEASURED").closest("li")).toContainElement(
      screen.getByRole("link", { name: "Choose storage" }),
    );
    expect(
      screen.getByRole("link", { name: "Choose storage" }),
    ).toHaveAttribute("href", "/finished-goods/pallets/measured/storage");
    expect(
      within(screen.getByText("P-SIMPLE").closest("li")!).getByRole("link", {
        name: "Scan packages",
      }),
    ).toHaveAttribute(
      "href",
      "/finished-goods/packages/scan?unitId=simple&batchId=batch-s",
    );
    expect(
      within(section(/^Awaiting measurement/)).getByRole("link", {
        name: "Scan packages",
      }),
    ).toHaveAttribute(
      "href",
      "/finished-goods/packages/scan?unitId=pallet-m&batchId=batch-m",
    );
  });

  it("groups held work by state with age, owner and a resume action into the existing screens", () => {
    renderWork();
    expect(
      screen.getByRole("heading", { level: 1, name: "Open work" }),
    ).toBeInTheDocument();
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("openWork"),
      { warehouseId: "warehouse-a" },
    );
    const reserved = section(/^Reserved/);
    const move = within(reserved).getByText("P-000012").closest("li")!;
    expect(move).toHaveTextContent("3d ago");
    expect(move).toHaveTextContent("Handled by Somchai");
    expect(move).toHaveTextContent(
      "BLDG-A · Floor 1 · FG-A · POS-000001 → BLDG-A · Floor 1 · FG-A · POS-000002",
    );
    expect(
      within(move).getByRole("link", { name: "Open move" }),
    ).toHaveAttribute("href", "/finished-goods/pallets/pallet-r/move");
    const put = within(reserved).getByText("P-000013").closest("li")!;
    expect(put).toHaveTextContent("Handled by you");
    expect(
      within(put).getByRole("link", { name: "Continue placement" }),
    ).toHaveAttribute("href", "/finished-goods/pallets/pallet-p");
    const issue = section(/^Issues/);
    expect(issue).toHaveTextContent("Destination aisle blocked");
    expect(
      within(issue).getByRole("link", { name: "Continue move" }),
    ).toHaveAttribute("href", "/finished-goods/pallets/pallet-i/move");
    expect(
      within(section(/^Awaiting measurement/)).getByRole("link", {
        name: "Scan packages",
      }),
    ).toHaveAttribute("href", "/finished-goods/packages/scan?unitId=pallet-m");
    expect(section(/^Awaiting measurement/)).toHaveTextContent("45m ago");
    expect(
      within(section(/^Awaiting storage/)).getByRole("link", {
        name: "Choose storage",
      }),
    ).toHaveAttribute("href", "/finished-goods/pallets/pallet-s/storage");
    expect(section(/^Awaiting storage/)).toHaveTextContent(
      "Partial: only the 50 oldest are shown.",
    );
    expect(screen.queryByRole("region", { name: /^Moving/ })).toBeNull();
    // Every link opens a screen that already ships; resume keeps its checks.
    const hrefs = screen
      .getAllByRole("link")
      .flatMap((link) => link.getAttribute("href") ?? []);
    expect(
      hrefs.every((href) =>
        /^\/finished-goods(\/pallets\/[\w-]+(\/(move|storage))?|\/packages\/scan\?unitId=[\w-]+)?$/.test(
          href,
        ),
      ),
    ).toBe(true);
  });

  it("styles the all/mine choice as a view switch, not a primary action", () => {
    renderWork();
    const group = screen.getByRole("group", { name: "Show work" });
    const all = within(group).getByRole("button", { name: "All work" });
    const mine = within(group).getByRole("button", { name: "My work" });
    // The pressed view uses the shared quiet "active" style, never bg-primary.
    expect(all).toHaveClass("bg-accent-surface");
    expect(all).not.toHaveClass("bg-primary");
    expect(mine).not.toHaveClass("bg-primary");
    fireEvent.click(mine);
    expect(mine).toHaveClass("bg-accent-surface");
    expect(all).not.toHaveClass("bg-accent-surface");
  });

  it("filters to my work and to one building without changing the query", () => {
    renderWork();
    fireEvent.click(screen.getByRole("button", { name: "My work" }));
    expect(screen.getByRole("button", { name: "My work" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByText("P-000012")).toBeNull();
    expect(screen.getByText("P-000013")).toBeInTheDocument();
    expect(screen.getByText("P-000014")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All work" }));
    chooseOption("Building or floor", "BLDG-A");
    expect(screen.getByText("P-000012")).toBeInTheDocument();
    expect(screen.queryByText("P-000013")).toBeNull();
    expect(screen.queryByText("P-000010")).toBeNull();
    expect(
      screen.getByText(
        "Units that are not in a building yet are hidden while a building or floor is selected.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "My work" }));
    // Awaiting storage was cut off, so the empty answer is not complete.
    expect(screen.getByText("No match in the checked work")).toBeVisible();
    expect(screen.getByText("Partial results")).toBeVisible();
    expect(screen.queryByText("No open work")).toBeNull();
    expect(
      mocks.query.mock.calls.every(
        ([, args]) => JSON.stringify(args) === '{"warehouseId":"warehouse-a"}',
      ),
    ).toBe(true);
  });

  it.each([
    ["en", "Building or floor", "BLDG-A", "All buildings"],
    ["th", "อาคารหรือชั้น", "BLDG-A", "ทุกอาคาร"],
  ] as const)(
    "clears the location filter back to all buildings in %s",
    (locale, label, building, allLabel) => {
      renderWork(locale);
      chooseOption(label, building);
      expect(screen.getByText("P-000012")).toBeInTheDocument();
      expect(screen.queryByText("P-000010")).toBeNull();
      expect(screen.queryByText("P-000013")).toBeNull();
      chooseOption(label, allLabel);
      expect(screen.getByText("P-000010")).toBeInTheDocument();
      expect(screen.getByText("P-000012")).toBeInTheDocument();
      expect(screen.getByText("P-000013")).toBeInTheDocument();
    },
  );

  it("removes completed work live and shows the empty state when nothing is open", () => {
    const view = renderWork();
    expect(screen.getByText("P-000014")).toBeInTheDocument();
    current = querySuccess({
      ...queue,
      groups: { ...queue.groups, issue: [] },
    });
    view.refresh();
    expect(screen.queryByText("P-000014")).toBeNull();
    current = querySuccess({
      groups: { measure: [], place: [], reserved: [], moving: [], issue: [] },
      truncated: queue.truncated,
    });
    view.refresh();
    expect(screen.getByText("No open work")).toBeInTheDocument();
  });

  it("gives a read-only operator details links only", () => {
    mocks.canManage = false;
    renderWork();
    const links = screen
      .getAllByRole("link")
      .filter((link) => link.textContent === "View details");
    expect(links).toHaveLength(5);
    expect(screen.queryByRole("link", { name: "Open move" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Scan packages" })).toBeNull();
  });

  it("refreshes ages each minute and shows Thai groups", () => {
    renderWork("th");
    expect(screen.getByRole("region", { name: /^รอวัด/ })).toHaveTextContent(
      "ค้าง 45 นาที",
    );
    act(() => {
      vi.advanceTimersByTime(15 * 60_000);
    });
    expect(screen.getByRole("region", { name: /^รอวัด/ })).toHaveTextContent(
      "ค้าง 1 ชม.",
    );
    expect(ageText(NOW - 3 * DAY, NOW, false)).toBe("3d");
  });

  it("shows the access denial with its request reference", () => {
    current = queryDenied("req_open_work");
    renderWork();
    expect(screen.getByRole("alert")).toHaveTextContent("req_open_work");
  });
});

describe("partial open work coverage", () => {
  it("tells a filtered view that unchecked work may match even when nothing is visible", () => {
    current = querySuccess({
      ...queue,
      groups: {
        ...queue.groups,
        issue: [],
        reserved: queue.groups.reserved.filter((row) => !row.owner?.mine),
      },
      truncated: { ...queue.truncated, reserved: true },
    });
    renderWork();
    // Unfiltered, visible truncated groups carry their own notice only.
    expect(screen.queryByText("Partial results")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "My work" }));
    expect(screen.getByText("Partial results")).toBeVisible();
    expect(
      screen.getByText(/Awaiting storage, Reserved\./),
    ).toBeInTheDocument();
    expect(screen.getByText("No match in the checked work")).toBeVisible();
    expect(screen.queryByText("No work matches these filters")).toBeNull();
    expect(screen.queryByText("No open work")).toBeNull();
  });

  it("reports a truncated group that has nothing visible without any filter", () => {
    current = querySuccess({
      ...queue,
      groups: { ...queue.groups, issue: [] },
      truncated: { ...queue.truncated, issue: true },
    });
    renderWork();
    expect(screen.getByText("Partial results")).toBeVisible();
    expect(screen.queryByRole("region", { name: /^Issues/ })).toBeNull();
  });
});

it("says what a combined group covers and labels each shown move without a pickup time", () => {
  current = querySuccess({
    ...queue,
    groups: {
      ...queue.groups,
      moving: [
        row({
          key: "move:move-m",
          state: "IN_TRANSIT",
          palletId: "pallet-m2",
          palletCode: "P-000020",
          moveId: "move-m",
          owner: { name: "Somchai", mine: false },
          pickupUnknown: true,
        }),
        row({
          key: "move:move-n",
          state: "IN_TRANSIT",
          palletId: "pallet-n",
          palletCode: "P-000021",
          moveId: "move-n",
          owner: { name: "Fixture A", mine: true },
        }),
      ],
      issue: [
        { ...queue.groups.issue[0]!, pickupUnknown: true },
        ...queue.groups.issue.slice(1),
      ],
    },
    truncated: { ...queue.truncated, reserved: true, issue: true },
  });
  renderWork();
  expect(section(/^Reserved/)).toHaveTextContent(
    "Partial: this group combines kinds of work and shows at most 50 of each, oldest first. More exist.",
  );
  // Issues are found only in the checked move windows, and say so.
  expect(section(/^Issues/)).toHaveTextContent(
    "Partial: issues are found only among the 50 oldest prepared and moving moves. More moves exist, so an issue may be missing.",
  );
  const label = "No pickup time recorded · age from when the move was prepared";
  const labelled = (name: RegExp) =>
    within(section(name))
      .getAllByRole("listitem")
      .filter((item) => item.textContent?.includes(label))
      .map((item) => within(item).getAllByRole("link")[0]!.textContent);
  expect(labelled(/^Moving/)).toEqual(["P-000020"]);
  expect(labelled(/^Issues/)).toEqual([queue.groups.issue[0]!.palletCode]);
  // Under a filter only shown rows carry a label: a hidden move takes its
  // label with it rather than leaving a count behind.
  fireEvent.click(screen.getByRole("button", { name: "My work" }));
  expect(within(section(/^Moving/)).queryByText(label)).toBeNull();
  expect(section(/^Moving/)).toHaveTextContent("P-000021");
});

it("reads an earlier result without a limit or pickup labels", () => {
  const { limit: _limit, ...older } = queue;
  current = querySuccess({
    ...older,
    truncated: { ...queue.truncated, moving: true },
    groups: {
      ...queue.groups,
      moving: [
        row({
          key: "move:move-m",
          state: "IN_TRANSIT",
          palletId: "pallet-m2",
          palletCode: "P-000020",
          moveId: "move-m",
        }),
      ],
    },
  });
  renderWork();
  expect(section(/^Moving/)).toHaveTextContent("only the 50 oldest");
  expect(screen.queryByText(/No pickup time recorded/)).toBeNull();
});
