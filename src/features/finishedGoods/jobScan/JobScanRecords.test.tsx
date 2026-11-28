import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as ClerkModule from "@clerk/nextjs";
import type * as RowModule from "./JobScanRecordRow";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { getFunctionName } from "convex/server";
import { axe } from "jest-axe";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearCursorPositions } from "@/hooks/useCursorPagination";
import { messagesFor } from "@/i18n/messages";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  finishedGoodsWorkspace,
  querySuccess,
  writeFailure,
  writeSuccess,
} from "@tests/fixtures/finished-goods-ui";
import { JobScanRecordsScreen } from "./JobScanRecords";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { jobScanRecordSearchPath } from "@/lib/navigation";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";

const mocks = vi.hoisted(() => ({
  canManage: true,
  warehouseId: "warehouse-a",
  extraWarehouses: [] as { id: string; code: string; name: string }[],
  selectWarehouse: vi.fn(),
  replace: vi.fn(),
  paginated: false,
  denied: false,
  records: [
    {
      id: "scan-a",
      factoryOrder: "FO001",
      productBarcodeText: "PRODUCT-A",
      locationText: "Dock",
      mapped: false,
      source: "MANUAL",
      createdAt: 1000,
      version: 1,
    },
    {
      id: "scan-b",
      factoryOrder: "FO002",
      productBarcodeText: "PRODUCT-B",
      locationText: "F1-L1",
      mapped: true,
      source: "BARCODE",
      createdAt: 2000,
      version: 1,
    },
    {
      id: "scan-c",
      factoryOrder: "FO003",
      productBarcodeText: "PRODUCT-C",
      locationText: "Dock",
      mapped: false,
      source: "AI",
      createdAt: 3000,
      version: 1,
    },
  ],
  deleteScans:
    vi.fn<
      (args: { ids: string[] }) => Promise<ReturnType<typeof writeSuccess>>
    >(),
  archiveScans:
    vi.fn<
      (args: { ids: string[] }) => Promise<ReturnType<typeof writeSuccess>>
    >(),
  link: vi.fn(),
  linkVersion: 1,
  linkBatches: [] as Record<string, unknown>[],
  linkCandidatesNull: false,
  purgeScans:
    vi.fn<
      (args: { ids: string[] }) => Promise<ReturnType<typeof writeSuccess>>
    >(),
  restoreScans:
    vi.fn<
      (args: { ids: string[] }) => Promise<ReturnType<typeof writeSuccess>>
    >(),
  archived: [] as Record<string, unknown>[],
  assign: vi.fn(),
  createLocation: vi.fn(),
  resolveLocation: vi.fn(),
  extractLocation: vi.fn(),
  /** Overrides the saved-record query for search and scan tests. */
  listJobScans: null as null | ((args: Record<string, unknown>) => unknown),
  /** Overrides the location picker query for single/multi-page picker tests. */
  searchLocations: null as null | ((args: Record<string, unknown>) => unknown),
  listCalls: [] as Record<string, unknown>[],
}));
const originalRecords = [...mocks.records];
const linkBatch = (patch: Record<string, unknown> = {}) => ({
  batchId: "batch-a",
  updatedAt: 20,
  revision: 1,
  lot: "FO001",
  status: "CREATED",
  lotMatches: true,
  linkedElsewhere: false,
  ...patch,
});

vi.mock("convex/react", () => {
  const convex = {
    useMutation: getTestMutation,
    useConvex: () => ({
      query: mocks.resolveLocation,
      action: mocks.extractLocation,
    }),
    useQuery: (
      ref: Parameters<typeof getFunctionName>[0],
      args: { filter: string; cursor: string | null },
    ) => {
      const name = getFunctionName(ref);
      if (name.endsWith(":jobScanLinkCandidates"))
        return mocks.linkCandidatesNull
          ? querySuccess(null)
          : querySuccess({
              version: mocks.linkVersion,
              linked: null,
              products: [
                {
                  productId: "product-a",
                  updatedAt: 10,
                  sku: "PRODUCT-A",
                  name: "Tray",
                  batches: mocks.linkBatches,
                },
              ],
            });
      if (name.endsWith(":searchPage"))
        return mocks.searchLocations
          ? mocks.searchLocations(args as unknown as Record<string, unknown>)
          : querySuccess({
              items: [
                { zoneId: "zone-a", code: "ZONE-A", name: "Warehouse A" },
              ],
              page: 1,
              pages: 1,
              total: 1,
              status: "ready",
              isDone: true,
            });
      if (name.endsWith(":options"))
        return querySuccess({
          buildings: [
            { id: "building-a", code: "A", name: "Building A", floors: [] },
          ],
        });
      if (name.endsWith(":resolve"))
        return querySuccess({
          ok: false,
          error: { code: "LOCATION_NOT_FOUND" },
        });
      if (mocks.denied) return { ok: false, requestId: "denied-query" };
      // The linked-warehouse gate skips its lookup while the warehouse is listed.
      if (name.endsWith(":readWarehouseScope") && (args as unknown) === "skip")
        return undefined;
      mocks.listCalls.push(args);
      if (mocks.listJobScans) return mocks.listJobScans(args);
      if ((args as Record<string, unknown>)["archived"] === true)
        return querySuccess({
          status: "ready",
          scanned: mocks.archived.length,
          items: mocks.archived,
          isDone: true,
          continueCursor: "",
        });
      const items = mocks.records.filter(
        (record) =>
          args.filter === "ALL" || record.mapped === (args.filter === "MAPPED"),
      );
      const offset = Number(args.cursor ?? 0);
      return querySuccess({
        status: "ready",
        scanned: items.length,
        items: mocks.paginated ? items.slice(offset, offset + 1) : items,
        isDone: !mocks.paginated || offset + 1 >= items.length,
        continueCursor: String(offset + 1),
      });
    },
  };
  return {
    ...convex,
    // The linked-warehouse gate reads its exact lookup without throwing.
    useQueries: (
      queries: Record<
        string,
        { query: Parameters<typeof convex.useQuery>[0]; args: never }
      >,
    ) =>
      Object.fromEntries(
        Object.entries(queries).map(([key, { query, args }]) => [
          key,
          convex.useQuery(query, args),
        ]),
      ),
  };
});
vi.mock("@clerk/nextjs", async (importOriginal) => ({
  ...(await importOriginal<typeof ClerkModule>()),
  useAuth: () => ({ isLoaded: true, userId: "user-a" }),
}));
vi.mock("@/hooks/useCanManage", () => ({
  useCanManage: () => mocks.canManage,
}));
vi.mock("../BarcodeCameraBox", () => ({
  BarcodeCameraBox: ({
    onCode,
    onReadWithAi,
    presentation = "default",
  }: {
    onCode: (code: string) => void;
    onReadWithAi?: () => void;
    presentation?: string;
  }) => (
    <div>
      <button data-presentation={presentation} onClick={() => onCode("ZONE-A")}>
        Scan test location
      </button>
      {onReadWithAi && (
        <button type="button" onClick={() => onReadWithAi()}>
          Read barcode photo with AI
        </button>
      )}
    </div>
  ),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceModule>()),
  useWorkspace: () => ({
    ...finishedGoodsWorkspace,
    warehouses: [
      ...finishedGoodsWorkspace.warehouses,
      ...mocks.extraWarehouses,
    ],
    selectWarehouse: mocks.selectWarehouse,
  }),
}));
// Pass-through row that counts its own renders per record, keeping memo.
const rowRenders = vi.hoisted(() => new Map<string, number>());
vi.mock("./JobScanRecordRow", async (importOriginal) => {
  const actual = await importOriginal<typeof RowModule>();
  const { memo } = await import("react");
  type Props = ComponentProps<typeof actual.JobScanRecordRow>;
  const row = actual.JobScanRecordRow as unknown as {
    type?: (props: Props) => ReactNode;
  };
  const render = (row.type ?? actual.JobScanRecordRow) as unknown as (
    props: Props,
  ) => ReactNode;
  function CountedRow(props: Props) {
    const id = props.record.id;
    rowRenders.set(id, (rowRenders.get(id) ?? 0) + 1);
    return render(props);
  }
  return {
    ...actual,
    JobScanRecordRow: row.type ? memo(CountedRow) : CountedRow,
  };
});
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (warehouseId: string) => ReactNode }) =>
    children(mocks.warehouseId),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ back: vi.fn(), replace: mocks.replace }),
}));

beforeEach(() => {
  registerTestMutation(fgRefs.assignJobScanLocation, mocks.assign);
  registerTestMutation(fgRefs.deleteJobScans, mocks.deleteScans);
  registerTestMutation(fgRefs.archiveJobScans, mocks.archiveScans);
  registerTestMutation(fgRefs.restoreJobScans, mocks.restoreScans);
  registerTestMutation(fgRefs.purgeArchivedJobScans, mocks.purgeScans);
  registerTestMutation(fgRefs.linkJobScan, mocks.link);
  mocks.link.mockReset().mockResolvedValue(writeSuccess("scan-a"));
  mocks.linkVersion = 1;
  mocks.linkBatches = [linkBatch()];
  mocks.linkCandidatesNull = false;
  registerTestMutation(fgRefs.createJobScanLocation, mocks.createLocation);

  vi.clearAllMocks();
  clearCursorPositions();
  mocks.canManage = true;
  mocks.warehouseId = "warehouse-a";
  mocks.extraWarehouses = [];
  mocks.selectWarehouse.mockReset();
  mocks.paginated = false;
  mocks.denied = false;
  mocks.listJobScans = null;
  mocks.searchLocations = null;
  mocks.listCalls = [];
  window.localStorage.clear();
  window.history.replaceState(null, "", "/en/finished-goods/scan/records");
  mocks.assign.mockResolvedValue(writeSuccess("scan-a"));
  mocks.createLocation.mockResolvedValue(writeSuccess("named-a"));
  mocks.resolveLocation.mockResolvedValue(
    querySuccess({ ok: false, error: { code: "LOCATION_NOT_FOUND" } }),
  );
  mocks.extractLocation.mockResolvedValue(
    querySuccess({
      ok: true,
      candidates: [{ code: "ZONE-A", labelText: null }],
    }),
  );
  mocks.records = [...originalRecords];
  mocks.deleteScans.mockImplementation(async ({ ids }) => {
    mocks.records = mocks.records.filter((record) => !ids.includes(record.id));
    return writeSuccess(ids[0]!);
  });
  mocks.archived = [];
  // Archive moves rows out of live views; restore moves them back.
  mocks.archiveScans.mockImplementation(async ({ ids }) => {
    mocks.archived.push(
      ...mocks.records
        .filter((record) => ids.includes(record.id))
        .map((record) => ({ ...record, version: record.version + 1 })),
    );
    mocks.records = mocks.records.filter((record) => !ids.includes(record.id));
    return writeSuccess(ids[0]!);
  });
  mocks.purgeScans.mockImplementation(async ({ ids }) => {
    mocks.archived = mocks.archived.filter(
      (record) => !ids.includes(record["id"] as string),
    );
    return writeSuccess(ids[0]!);
  });
  mocks.restoreScans.mockImplementation(async ({ ids }) => {
    const back = mocks.archived.filter((record) =>
      ids.includes(record["id"] as string),
    ) as unknown as typeof mocks.records;
    mocks.archived = mocks.archived.filter(
      (record) => !ids.includes(record["id"] as string),
    );
    mocks.records = [
      ...mocks.records,
      ...back.map((record) => ({ ...record, version: record.version + 1 })),
    ];
    return writeSuccess(ids[0]!);
  });
});

describe("scanned record deletion", () => {
  it("retains assignment targets and reuses the request after a lost response", async () => {
    const user = userEvent.setup();
    mocks.assign.mockRejectedValueOnce(new Error("NETWORK_ERROR"));
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(
      screen.getByRole("button", { name: "Set location for 1 record" }),
    );
    const location = screen.getByRole("button", { name: /ZONE-A/ });
    await user.click(location);
    expect(mocks.assign).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Change 1 ticket" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Retry location change" }),
      ).toBeEnabled(),
    );
    expect(
      screen.getByRole("checkbox", { name: "Select FO001", hidden: true }),
    ).toBeChecked();
    await user.click(
      screen.getByRole("button", { name: "Retry location change" }),
    );
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledTimes(2));
    expect(mocks.assign.mock.calls[0]).toEqual(mocks.assign.mock.calls[1]);
    await waitFor(() =>
      expect(
        screen.getByRole("checkbox", { name: "Select FO001" }),
      ).not.toBeChecked(),
    );
  });

  it("selects and deselects every record on the current page", async () => {
    const user = userEvent.setup();
    const { container } = renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    const selectAll = screen.getByRole("checkbox", {
      name: "Select all on this page",
    });
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    expect(selectAll).toBePartiallyChecked();
    await user.click(selectAll);
    expect(selectAll).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Select FO003" }),
    ).toBeChecked();
    expect(screen.getByText("2 records selected")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
    await user.click(selectAll);
    await waitFor(() =>
      expect(
        screen.getByRole("checkbox", { name: "Select FO001" }),
      ).not.toBeChecked(),
    );
    expect(
      screen.queryByRole("button", { name: "Archive 2 selected records" }),
    ).not.toBeInTheDocument();
  });

  it("changes the location of only the record chosen from its actions menu", async () => {
    const user = userEvent.setup();
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(screen.getByRole("checkbox", { name: "Select FO003" }));
    const actionsTrigger = screen.getByRole("button", {
      name: "Actions for record FO001",
    });
    await user.click(actionsTrigger);
    await user.click(screen.getByRole("menuitem", { name: "Change location" }));
    const dialog = await screen.findByRole("dialog", { name: "Set location" });
    expect(dialog).toHaveTextContent("FO001");
    expect(dialog).toHaveTextContent("Current · Dock");
    expect(
      within(dialog).getByRole("textbox", { name: "Search location" }),
    ).toHaveFocus();
    expect(
      screen.getByRole("checkbox", { name: "Select FO003", hidden: true }),
    ).toBeDisabled();
    expect(
      screen.getByRole("checkbox", { name: "Select FO003", hidden: true }),
    ).not.toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: /ZONE-A/ }));
    expect(mocks.assign).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Change 1 ticket" }));
    await waitFor(() =>
      expect(mocks.assign).toHaveBeenCalledWith({
        warehouseId: "warehouse-a",
        requestId: expect.any(String),
        ids: ["scan-a"],
        location: { zoneId: "zone-a" },
        expectedVersions: [{ id: "scan-a", version: 1 }],
      }),
    );
  });

  it("clears selection when changing pages, returning, or changing page size", async () => {
    mocks.paginated = true;
    const user = userEvent.setup();
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(
      screen.getByRole("checkbox", { name: "Select FO003" }),
    ).not.toBeChecked();
    expect(
      screen.queryByRole("button", { name: /Archive.*selected record/ }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    const checkbox = screen.getByRole("checkbox", { name: "Select FO001" });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    await user.click(
      screen.getByRole("combobox", { name: "Records per page" }),
    );
    await user.click(screen.getByRole("option", { name: "50" }));
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await user.click(
      screen.getByRole("button", { name: "Archive record FO003" }),
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Archive",
      }),
    );
    await waitFor(() =>
      expect(mocks.archiveScans).toHaveBeenCalledWith({
        warehouseId: "warehouse-a",
        ids: ["scan-c"],
        requestId: expect.any(String),
        expectedVersions: expect.any(Array),
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.records.some((record) => record.id === "scan-a")).toBe(true);
  });

  it("drops a live removed record from the selected deletion targets", async () => {
    const user = userEvent.setup();
    const view = renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    await user.click(
      screen.getByRole("checkbox", { name: "Select all on this page" }),
    );
    mocks.records = mocks.records.filter((record) => record.id !== "scan-a");
    view.rerender(<JobScanRecordsScreen />);
    await user.click(
      screen.getByRole("button", { name: "Archive 1 selected record" }),
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Archive",
      }),
    );
    await waitFor(() =>
      expect(mocks.archiveScans).toHaveBeenCalledWith({
        warehouseId: "warehouse-a",
        ids: ["scan-c"],
        requestId: expect.any(String),
        expectedVersions: expect.any(Array),
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("locks the assignment workflow until saving completes", async () => {
    mocks.paginated = true;
    const user = userEvent.setup();
    let finish!: (outcome: ReturnType<typeof writeSuccess>) => void;
    mocks.assign.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(
      screen.getByRole("button", {
        name: "Set location for 1 record",
      }),
    );
    const location = screen.getByRole("button", { name: /ZONE-A/ });
    await user.click(location);
    await user.click(screen.getByRole("button", { name: "Change 1 ticket" }));
    expect(location).toBeDisabled();
    for (const cancel of screen.getAllByRole("button", { name: "Cancel" }))
      expect(cancel).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "All", hidden: true }),
    ).toBeDisabled();
    // Records pager stays locked while the single-page compact picker omits its footer.
    for (const next of document.querySelectorAll<HTMLButtonElement>(
      'button[aria-label="Next page"]',
    ))
      expect(next).toBeDisabled();
    expect(
      screen.getByRole("textbox", { name: /Search Job No/, hidden: true }),
    ).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Change 1 ticket" }));
    expect(mocks.assign).toHaveBeenCalledTimes(1);
    await user.keyboard("{Escape}");
    expect(
      screen.getByRole("dialog", {
        name: "Review location change for 1 ticket",
      }),
    ).toBeInTheDocument();
    finish(writeSuccess("scan-a"));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Set location" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("checkbox", { name: "Select FO001" }),
      ).not.toBeChecked(),
    );
  });

  it("shows a denied query instead of loading indefinitely", () => {
    mocks.denied = true;
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    expect(screen.getByRole("alert")).toHaveTextContent("denied-query");
    expect(screen.queryByTestId("panel-LOADING")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("does not assign a QR lookup that finishes after cancelling its picker", async () => {
    const user = userEvent.setup();
    const location = querySuccess({
      ok: true,
      location: { zoneId: "zone-a", code: "ZONE-A", name: "Warehouse A" },
    });
    let finish!: (result: typeof location) => void;
    mocks.resolveLocation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(
      screen.getByRole("button", { name: "Set location for 1 record" }),
    );
    await user.click(screen.getByRole("button", { name: "Scan code" }));
    expect(
      screen.getByRole("button", { name: "Scan test location" }),
    ).toHaveAttribute("data-presentation", "fullscreen");
    await user.click(
      screen.getByRole("button", { name: "Scan test location" }),
    );
    expect(mocks.resolveLocation).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Close camera" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    finish(location);
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Set location" }),
      ).not.toBeInTheDocument(),
    );
    expect(mocks.assign).not.toHaveBeenCalled();
    expect(
      screen.getByRole("checkbox", { name: "Select FO001" }),
    ).toBeChecked();
  });

  it("confirms individual deletion and lets the user cancel without deleting", async () => {
    const user = userEvent.setup();
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    const trigger = screen.getByRole("button", {
      name: "Archive record FO001",
    });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", {
      name: "Archive 1 scanned record?",
    });
    expect(mocks.archiveScans).not.toHaveBeenCalled();
    expect(await axe(dialog)).toHaveNoViolations();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(mocks.archiveScans).not.toHaveBeenCalled();
    await waitFor(() => expect(trigger).toHaveFocus());

    await user.click(trigger);
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Archive",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByText("FO001")).not.toBeInTheDocument(),
    );
    expect(mocks.archiveScans).toHaveBeenCalledWith({
      warehouseId: "warehouse-a",
      ids: ["scan-a"],
      requestId: expect.any(String),
      expectedVersions: expect.any(Array),
    });
    expect(screen.getByText("FO003")).toBeInTheDocument();
  });

  it("deletes selected mapped and unmapped records and clears the action bar", async () => {
    const user = userEvent.setup();
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(screen.getByRole("button", { name: "All" }));
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(screen.getByRole("checkbox", { name: "Select FO002" }));
    await user.click(
      screen.getByRole("button", { name: "Archive 2 selected records" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Archive 2 scanned records?",
    });
    await user.click(within(dialog).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(mocks.archiveScans).toHaveBeenCalledWith({
      warehouseId: "warehouse-a",
      ids: ["scan-a", "scan-b"],
      requestId: expect.any(String),
      expectedVersions: expect.any(Array),
    });
    expect(screen.queryByText("FO001")).not.toBeInTheDocument();
    expect(screen.queryByText("FO002")).not.toBeInTheDocument();
    expect(screen.getByText("FO003")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /selected record/ }),
    ).not.toBeInTheDocument();
    expect(mocks.assign).not.toHaveBeenCalled();
  });

  it("keeps the selection and confirmation after failure, reusing the request on retry", async () => {
    const user = userEvent.setup();
    mocks.archiveScans.mockResolvedValueOnce(writeFailure("NOT_FOUND"));
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(
      screen.getByRole("button", { name: "Archive 1 selected record" }),
    );
    const dialog = screen.getByRole("dialog");
    const confirm = within(dialog).getByRole("button", {
      name: "Archive",
    });
    await user.click(confirm);
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("FO001")).toBeInTheDocument();
    expect(screen.getByLabelText("Select FO001")).toBeChecked();
    await user.click(confirm);
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(mocks.archiveScans.mock.calls[0]).toEqual(
      mocks.archiveScans.mock.calls[1],
    );
  });

  it("prevents repeated confirmation and dismissal while deletion is pending", async () => {
    const user = userEvent.setup();
    let finish!: (outcome: ReturnType<typeof writeSuccess>) => void;
    mocks.archiveScans.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(
      screen.getByRole("button", { name: "Archive record FO001" }),
    );
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Archive" }));
    expect(
      within(dialog).getByRole("button", { name: "Archiving…" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(dialog).toBeInTheDocument();
    expect(mocks.archiveScans).toHaveBeenCalledTimes(1);
    finish(writeSuccess("scan-a"));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it.each(["archive", "purge"] as const)(
    "holds %s confirmation during hashing and drops it on unmount",
    async (kind) => {
      const user = userEvent.setup();
      const view = renderWithIntl(<JobScanRecordsScreen />, {
        locale: "en",
        workspace: false,
      });
      if (kind === "purge") {
        mocks.archived = [mocks.records[0]!];
        await user.click(
          screen.getByRole("button", { name: "Archived records" }),
        );
      }
      await user.click(
        screen.getByRole("button", {
          name:
            kind === "archive"
              ? "Archive record FO001"
              : "Delete record FO001 permanently",
        }),
      );
      let finish!: (value: ArrayBuffer) => void;
      const digest = vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      try {
        const dialog = screen.getByRole("dialog");
        await user.click(
          within(dialog).getByRole("button", {
            name: kind === "archive" ? "Archive" : "Delete permanently",
          }),
        );
        const cancel = within(dialog).getByRole("button", { name: "Cancel" });
        const disabledDuringDigest = (cancel as HTMLButtonElement).disabled;
        await user.click(cancel);
        await user.keyboard("{Escape}");
        const stayedOpen = dialog.isConnected;
        view.unmount();
        await act(async () => finish(new ArrayBuffer(32)));
        expect(mocks.archiveScans).not.toHaveBeenCalled();
        expect(mocks.purgeScans).not.toHaveBeenCalled();
        expect(Object.keys(localStorage).join(" ")).not.toMatch(
          /fg-job-scan-archive-pending/,
        );
        expect(disabledDuringDigest).toBe(true);
        expect(stayedOpen).toBe(true);
      } finally {
        digest.mockRestore();
      }
    },
  );

  it("shows Thai deletion labels and hides write controls for viewers", () => {
    const view = renderWithIntl(<JobScanRecordsScreen />, {
      locale: "th",
      workspace: false,
    });
    expect(
      screen.getByRole("button", { name: "เก็บถาวรบันทึก FO001" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "ระบุตำแหน่ง FO001" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("ไม่ระบุ")).toHaveLength(2);
    expect(screen.queryByText("ระบุ")).not.toBeInTheDocument();
    view.unmount();
    mocks.canManage = false;
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "th",
      workspace: false,
    });
    expect(
      screen.queryByRole("button", { name: /เก็บถาวรบันทึก|ลบรายการ/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: /^(?:ระบุตำแหน่ง|เปลี่ยนตำแหน่ง) /,
      }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});

describe("saved record search and paging", () => {
  const record = (id: string, factoryOrder: string) => ({
    ...originalRecords[0]!,
    id,
    factoryOrder,
  });

  it("shows rows found so far while a bounded search continues, then settles", async () => {
    const user = userEvent.setup();
    const pending = new Set<string>();
    mocks.listJobScans = (args) => {
      if (!args["search"])
        return querySuccess({
          status: "ready",
          items: [record("scan-a", "FO001")],
          isDone: true,
          continueCursor: "",
          scanned: 1,
        });
      if (!args["scanCursor"])
        return querySuccess({
          status: "scanning",
          items: [record("scan-x", "TRAY-1")],
          isDone: false,
          continueCursor: "",
          scanCursor: "scan-1",
          scanned: 100,
        });
      // The continuation is in flight until the test releases it.
      if (pending.has("hold")) return undefined;
      return querySuccess({
        status: "ready",
        items: [record("scan-x", "TRAY-1"), record("scan-y", "TRAY-2")],
        isDone: false,
        continueCursor: "page-2",
        scanned: 140,
      });
    };
    pending.add("hold");
    const view = renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    await user.type(
      screen.getByRole("textbox", { name: /Search Job No/, hidden: true }),
      "tray",
    );
    // No request for partial keystrokes; feedback starts immediately.
    expect(screen.getByRole("status")).toHaveTextContent(
      "Searching saved records…",
    );
    expect(mocks.listCalls.some((args) => args["search"] === "tr")).toBe(false);
    expect(await screen.findByText("TRAY-1")).toBeInTheDocument();
    expect(
      screen.getByText(/^Searching… 100 records checked so far/),
    ).toHaveTextContent("Actions are available once this page is up to date.");
    // Retained rows are read-only while their continuation is unresolved.
    expect(
      screen.getByRole("checkbox", { name: "Select TRAY-1" }),
    ).toBeDisabled();
    expect(screen.getByRole("list")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("No records match “tray”.")).toBeNull();
    // Current clients opt into progressive scanning of one logical page.
    expect(mocks.listCalls.at(-1)).toMatchObject({
      search: "tray",
      scanCursor: "scan-1",
      cursor: null,
      progressive: true,
    });
    // A pager cannot advance from an unfinished page.
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
    pending.clear();
    view.rerender(<JobScanRecordsScreen />);
    expect(await screen.findByText("TRAY-2")).toBeInTheDocument();
    expect(screen.queryByText(/checked so far/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    // The new page starts fresh: an earlier page's continuation is not reused.
    const nextPage = mocks.listCalls.find(
      (args) => args["cursor"] === "page-2",
    );
    expect(nextPage).toMatchObject({ search: "tray" });
    expect(nextPage).not.toHaveProperty("scanCursor");
  });

  it("separates a settled no-match result from an unfinished search", async () => {
    const user = userEvent.setup();
    mocks.listJobScans = (args) =>
      querySuccess({
        status: "ready",
        items: args["search"] ? [] : [record("scan-a", "FO001")],
        isDone: true,
        continueCursor: "",
        scanned: 1000,
      });
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.type(
      screen.getByRole("textbox", { name: /Search Job No/, hidden: true }),
      "zzz",
    );
    // The correction queue offers a one-click escape before clearing.
    expect(
      await screen.findByText("No results in Needs location"),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Search all records" }),
    );
    expect(
      await screen.findByText("No records match “zzz”."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByText("FO001")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /Search Job No/ })).toHaveValue(
      "",
    );
  });

  it("restores status and search from the URL after Back or refresh", async () => {
    const user = userEvent.setup();
    const view = renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(screen.getByRole("button", { name: "All" }));
    await user.type(
      screen.getByRole("textbox", { name: /Search Job No/, hidden: true }),
      "FO00",
    );
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get("scans")).toBe(
        JSON.stringify({ filter: "ALL", search: "FO00" }),
      ),
    );
    view.unmount();
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("textbox", { name: /Search Job No/ })).toHaveValue(
      "FO00",
    );
    await waitFor(() =>
      expect(mocks.listCalls.at(-1)).toMatchObject({
        filter: "ALL",
        search: "FO00",
      }),
    );
  });

  it("finds a mapped job from an empty correction-queue search in one click and keeps the queue", async () => {
    const user = userEvent.setup();
    // The mock filters by status and search, as the ledger query does.
    mocks.listJobScans = (args) => {
      const needle = String(args["search"] ?? "");
      const items = mocks.records.filter(
        (row) =>
          (args["filter"] === "ALL" ||
            row.mapped === (args["filter"] === "MAPPED")) &&
          row.factoryOrder.includes(needle),
      );
      return querySuccess({
        status: "ready",
        items,
        isDone: true,
        continueCursor: "",
        scanned: items.length,
      });
    };
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.type(
      screen.getByRole("textbox", { name: /Search Job No/, hidden: true }),
      "FO002",
    );
    expect(
      await screen.findByText("No results in Needs location"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("job-scan-search-scope")).toHaveTextContent(
      "Searching in Needs location",
    );
    await user.click(
      screen.getByRole("button", { name: "Search all records" }),
    );
    expect(await screen.findByText("FO002")).toBeInTheDocument();
    expect(screen.getByTestId("job-scan-search-scope")).toHaveTextContent(
      "Searching all records",
    );
    expect(mocks.listCalls.at(-1)).toMatchObject({
      filter: "ALL",
      search: "FO002",
    });
    // The remembered triage view stays the queue for the next visit.
    expect(
      JSON.parse(
        new URLSearchParams(window.location.search).get("scans") ?? "{}",
      ),
    ).toMatchObject({ filter: "UNMAPPED", search: "FO002", allRecords: true });
    await user.click(
      screen.getByRole("button", { name: "Back to Needs location" }),
    );
    await waitFor(() =>
      expect(mocks.listCalls.at(-1)).toMatchObject({
        filter: "UNMAPPED",
        search: "FO002",
      }),
    );
    expect(
      screen.getByRole("button", { name: "Needs location" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("retries a refused first page with a new subscription identity", async () => {
    const user = userEvent.setup();
    // Answers depend on arguments only, as a Convex subscription does.
    mocks.listJobScans = (args) =>
      args["attempt"] === 1
        ? querySuccess({
            status: "ready",
            items: [record("scan-a", "FO001")],
            isDone: true,
            continueCursor: "",
            scanned: 1,
          })
        : querySuccess({
            status: "reset",
            items: [],
            isDone: true,
            continueCursor: "",
            scanned: 0,
          });
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "th",
      workspace: false,
    });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("โหลดรายการไม่สำเร็จ");
    const distinct = () =>
      new Set(mocks.listCalls.map((args) => JSON.stringify(args)));
    expect(distinct().size).toBe(1);
    await user.click(screen.getByRole("button", { name: "ลองอีกครั้ง" }));
    expect(distinct().size).toBe(2);
    expect(mocks.listCalls.at(-1)).toMatchObject({
      cursor: null,
      attempt: 1,
    });
    expect(await screen.findByText("FO001")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("retained rows and scan recovery", () => {
  const row = { ...originalRecords[0]! };
  const scanning = (scanCursor: string | undefined, scanned = 100) =>
    querySuccess({
      status: "scanning",
      items: [row],
      isDone: false,
      continueCursor: "",
      ...(scanCursor === undefined ? {} : { scanCursor }),
      scanned,
    });
  const ready = querySuccess({
    status: "ready",
    items: [row],
    isDone: true,
    continueCursor: "",
    scanned: 1,
  });
  const render = () =>
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });

  it("keeps retained rows readable but blocks every action while the continuation is pending", async () => {
    const user = userEvent.setup();
    // The audit's probe: the continuation answer never arrives.
    mocks.listJobScans = (args) =>
      args["scanCursor"] ? undefined : scanning("scan-in-flight");
    render();
    await waitFor(() =>
      expect(mocks.listCalls.at(-1)).toMatchObject({
        scanCursor: "scan-in-flight",
      }),
    );
    expect(screen.getByText("FO001")).toBeInTheDocument();
    expect(screen.getByRole("list")).toHaveAttribute("aria-busy", "true");
    const checkbox = screen.getByRole("checkbox", { name: "Select FO001" });
    expect(checkbox).toBeDisabled();
    expect(
      screen.getByRole("checkbox", { name: "Select all on this page" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Archive record FO001" }),
    ).toBeDisabled();
    // Never natively disabled, so a closing Dialog can return focus to it.
    expect(
      screen.getByRole("button", { name: "Actions for record FO001" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByRole("button", { name: "Set location for FO001" }),
    ).toBeDisabled();
    await user.click(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(
      screen.queryByRole("button", { name: /selected record/ }),
    ).toBeNull();
    expect(mocks.archiveScans).not.toHaveBeenCalled();
  });

  it("holds an open deletion confirmation while its rows are being updated", async () => {
    const user = userEvent.setup();
    let phase: "ready" | "updating" = "ready";
    mocks.listJobScans = (args) =>
      phase === "ready"
        ? ready
        : args["scanCursor"]
          ? undefined
          : scanning("scan-next");
    const view = render();
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(
      screen.getByRole("button", { name: "Archive 1 selected record" }),
    );
    const dialog = screen.getByRole("dialog");
    // A live update makes this page continue scanning behind the dialog.
    phase = "updating";
    view.rerender(<JobScanRecordsScreen />);
    await waitFor(() =>
      expect(mocks.listCalls.at(-1)).toMatchObject({ scanCursor: "scan-next" }),
    );
    const confirm = within(dialog).getByRole("button", { name: "Archive" });
    expect(confirm).toBeDisabled();
    expect(dialog).toHaveTextContent(
      "Actions are available once this page is up to date.",
    );
    await user.click(confirm);
    expect(mocks.archiveScans).not.toHaveBeenCalled();
    // Cancelling is still possible.
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("dismisses deletion when a live result removes its target from the page", async () => {
    const user = userEvent.setup();
    const view = render();
    await user.click(
      screen.getByRole("button", { name: "Archive record FO001" }),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    // The record now fails this page's filter; another fresh result arrives.
    mocks.records = originalRecords.filter((record) => record.id !== "scan-a");
    view.rerender(<JobScanRecordsScreen />);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("FO001")).toBeNull();
    expect(screen.getByText("FO003")).toBeInTheDocument();
    expect(mocks.archiveScans).not.toHaveBeenCalled();
  });

  it("holds an open location assignment while its rows are being updated", async () => {
    const user = userEvent.setup();
    let phase: "ready" | "updating" = "ready";
    mocks.listJobScans = (args) =>
      phase === "ready"
        ? ready
        : args["scanCursor"]
          ? undefined
          : scanning("scan-next");
    const view = render();
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(
      screen.getByRole("button", { name: "Set location for 1 record" }),
    );
    const location = screen.getByRole("button", { name: /ZONE-A/ });
    phase = "updating";
    view.rerender(<JobScanRecordsScreen />);
    await waitFor(() => expect(location).toBeDisabled());
    await user.click(location);
    expect(mocks.assign).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
  });

  it.each([
    [
      "repeats the cursor it was sent",
      (cursor: unknown) => scanning(String(cursor)),
    ],
    ["omits its continuation cursor", () => scanning(undefined)],
  ])(
    "stops automatic continuation when a scanning answer %s",
    async (_label, answer) => {
      const user = userEvent.setup();
      mocks.listJobScans = (args) =>
        args["attempt"] === 1
          ? ready
          : args["scanCursor"]
            ? answer(args["scanCursor"])
            : scanning("scan-1");
      render();
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("The search stopped making progress.");
      const distinct = new Set(
        mocks.listCalls.map((args) => JSON.stringify(args)),
      );
      expect(distinct.size).toBeLessThanOrEqual(2);
      // The fresh partial rows of the stalled answer stay actionable.
      expect(screen.getByText("FO001")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(mocks.listCalls.at(-1)).toMatchObject({ attempt: 1 });
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    },
  );

  it("pauses a long search after its automatic budget and resumes on request", async () => {
    const user = userEvent.setup();
    mocks.listJobScans = (args) => {
      const step = Number(String(args["scanCursor"] ?? "scan-0").slice(5));
      return scanning(`scan-${step + 1}`, (step + 1) * 100);
    };
    render();
    expect(
      await screen.findByText(
        "Still searching: 5,100 records checked for this page.",
      ),
    ).toBeInTheDocument();
    const requested = () =>
      new Set(mocks.listCalls.map((args) => args["scanCursor"])).size;
    expect(requested()).toBe(51);
    await user.click(screen.getByRole("button", { name: "Keep searching" }));
    await screen.findByText(
      "Still searching: 10,100 records checked for this page.",
    );
    expect(requested()).toBe(101);
  });
});

it("renders a saved provider URL in the record thumbnail and full photo dialog", async () => {
  const user = userEvent.setup();
  const imageUrl = "https://example.ufs.sh/f/saved-ticket.jpg";
  mocks.listJobScans = () =>
    querySuccess({
      status: "ready",
      scanned: 1,
      items: [{ ...originalRecords[0], imageUrl }],
      isDone: true,
      continueCursor: null,
    });
  const { container } = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
  });
  const trigger = await screen.findByRole("button", { name: "Open photo" });
  expect(container.querySelector("img")).toHaveAttribute("src", imageUrl);
  await user.click(trigger);
  expect(
    within(screen.getByRole("dialog", { name: "Open photo" })).getByRole(
      "img",
      { name: "Open photo" },
    ),
  ).toHaveAttribute("src", imageUrl);
});

it("native Back closes Location assignment and retains the selected records", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/th/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan/records?filter=keep#rows",
  );
  const user = userEvent.setup();
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
  });
  try {
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(
      screen.getByRole("button", { name: "Set location for 1 record" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Set location" }),
    ).toBeInTheDocument();
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Set location" })).toBeNull(),
    );
    expect(
      screen.getByRole("checkbox", { name: "Select FO001" }),
    ).toBeChecked();
    expect(window.location.search + window.location.hash).toBe(
      "?filter=keep#rows",
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/th/finished-goods/scan?origin=kept#scanner"),
    );
  } finally {
    view.unmount();
    stop();
  }
});

it.each(["Cancel", "Close", "Escape"])(
  "explicit location %s retires the picker before Forward and the next Back",
  async (dismissal) => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/th/finished-goods/scan?origin=kept#scanner",
    );
    const stop = trackAppHistory();
    window.history.pushState(
      {},
      "",
      "/en/finished-goods/scan/records?filter=keep#rows",
    );
    const user = userEvent.setup();
    const view = renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    try {
      await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
      const bulkButton = screen.getByRole("button", {
        name: "Set location for 1 record",
      });
      await user.click(bulkButton);
      const dialog = screen.getByRole("dialog", { name: "Set location" });
      expect(await axe(dialog)).toHaveNoViolations();
      if (dismissal === "Escape") await user.keyboard("{Escape}");
      else
        await user.click(
          within(dialog).getByRole("button", { name: dismissal }),
        );
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "Set location" }),
        ).toBeNull(),
      );
      await waitFor(() =>
        expect(window.location.search + window.location.hash).toBe(
          "?filter=keep#rows",
        ),
      );
      await waitFor(() => expect(bulkButton).toHaveFocus());
      expect(mocks.assign).not.toHaveBeenCalled();
      expect(
        screen.getByRole("checkbox", { name: "Select FO001" }),
      ).toBeChecked();
      await act(async () => {
        const visited = new Promise<void>((resolve) =>
          window.addEventListener("popstate", () => resolve(), { once: true }),
        );
        window.history.forward();
        await visited;
      });
      await waitFor(() =>
        expect(window.location.search + window.location.hash).toBe(
          "?filter=keep#rows",
        ),
      );
      expect(screen.queryByRole("dialog", { name: "Set location" })).toBeNull();
      act(() => window.history.back());
      await waitFor(() =>
        expect(
          window.location.pathname +
            window.location.search +
            window.location.hash,
        ).toBe("/th/finished-goods/scan?origin=kept#scanner"),
      );
    } finally {
      view.unmount();
      stop();
    }
  },
);

it("shows the verified destination details before confirming a location change", async () => {
  mocks.resolveLocation.mockResolvedValueOnce(
    querySuccess({
      ok: true,
      location: {
        locationId: "named-a",
        code: "DOCK NORTH",
        name: "Receiving bay",
        buildingId: "building-a",
        buildingName: "Building A",
        floorId: "floor-a",
        floorNumber: 0,
        layoutPending: true,
      },
    }),
  );
  const user = userEvent.setup();
  renderWithIntl(<JobScanRecordsScreen />, { locale: "en", workspace: false });
  await user.click(
    screen.getByRole("button", { name: "Set location for FO001" }),
  );
  const picker = within(screen.getByRole("dialog", { name: "Set location" }));
  await user.click(picker.getByRole("button", { name: "Scan code" }));
  const camera = within(
    await screen.findByRole("dialog", { name: "Scan code" }),
  );
  await user.click(camera.getByRole("button", { name: "Scan test location" }));
  const review = await screen.findByRole("dialog", {
    name: "Review location change for 1 ticket",
  });
  expect(review).toHaveTextContent(/to DOCK NORTH.*From Dock/);
  expect(review).toHaveAccessibleDescription(
    expect.stringContaining(
      "Building A · Floor 0 · Receiving bay · Location recorded · Layout pending",
    ),
  );
  expect(mocks.assign).not.toHaveBeenCalled();
});

it("requires review and blocks a stale multi-ticket location snapshot without writing", async () => {
  const user = userEvent.setup();
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  await user.click(
    screen.getByRole("checkbox", { name: "Select all on this page" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Set location for 2 records" }),
  );
  const picker = screen.getByRole("dialog", {
    name: "Set location for selected",
  });
  expect(picker).toHaveTextContent("2 records selected");
  await user.click(within(picker).getByRole("button", { name: /ZONE-A/ }));
  expect(mocks.assign).not.toHaveBeenCalled();
  expect(
    screen.getByRole("dialog", {
      name: "Review location change for 2 tickets",
    }),
  ).toHaveTextContent(/to ZONE-A.*From Dock/);
  mocks.records = mocks.records.map((record) =>
    record.id === "scan-a" ? { ...record, version: 2 } : record,
  );
  view.rerender(<JobScanRecordsScreen />);
  expect(
    screen.getByRole("button", { name: "Change 2 tickets" }),
  ).toBeDisabled();
  expect(mocks.assign).not.toHaveBeenCalled();
});

it("opens a save receipt with exactly its records and leaves the remembered queue alone", async () => {
  // A remembered Mapped preference must survive the receipt visit.
  const user = userEvent.setup();
  const first = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
  });
  await user.click(screen.getByRole("button", { name: "Location set" }));
  first.unmount();
  window.history.replaceState(
    null,
    "",
    `/en/finished-goods/scan/records?${new URLSearchParams({
      scans: JSON.stringify({ receipt: "receipt1" }),
    })}`,
  );
  mocks.listCalls = [];
  mocks.listJobScans = (args) =>
    querySuccess({
      status: "ready",
      // The receipt answer contains a mapped and an unmapped row.
      items:
        args["saveRequestId"] === "receipt1" ? mocks.records.slice(0, 2) : [],
      receipt: { found: true, total: 3, archived: 1, removed: 0 },
      isDone: true,
      continueCursor: "",
      scanned: 2,
    });
  renderWithIntl(<JobScanRecordsScreen />, { locale: "en", workspace: false });
  expect(
    await screen.findByText("Showing the 2 records from this save"),
  ).toBeInTheDocument();
  expect(
    screen.getByText("This save had 3 records. 1 archived since."),
  ).toBeInTheDocument();
  expect(mocks.listCalls.at(-1)).toMatchObject({
    filter: "ALL",
    saveRequestId: "receipt1",
  });
  expect(mocks.listCalls.at(-1)).not.toHaveProperty("search");
  expect(screen.getByText("FO001")).toBeInTheDocument();
  expect(screen.getByText("FO002")).toBeInTheDocument();
  // Status tabs and search are replaced by the exact receipt scope.
  expect(screen.queryByRole("group", { name: "Record status" })).toBeNull();
  expect(
    screen.getByRole("link", { name: "Show all records" }),
  ).toHaveAttribute("href", expect.stringMatching(/scan\/records$/));
  expect(
    JSON.parse(
      localStorage.getItem(
        Object.keys(localStorage).find((key) =>
          key.includes("job-scan-records"),
        )!,
      )!,
    ),
  ).toMatchObject({ filter: "MAPPED" });
  // Actions on receipt rows still work: Clear empties the page selection.
  await user.click(
    screen.getByRole("checkbox", { name: "Select all on this page" }),
  );
  expect(screen.getByText("2 selected on this page")).toBeInTheDocument();
});

it("archives with an optional reason and Undo restores the same records at their archived version", async () => {
  const user = userEvent.setup();
  renderWithIntl(<JobScanRecordsScreen />, { locale: "en", workspace: false });
  await user.click(
    screen.getByRole("button", { name: "Archive record FO001" }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Archive 1 scanned record?",
  });
  await user.type(
    within(dialog).getByRole("textbox", { name: "Reason (optional)" }),
    "Duplicate ticket",
  );
  await user.click(within(dialog).getByRole("button", { name: "Archive" }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(mocks.archiveScans).toHaveBeenCalledWith({
    warehouseId: "warehouse-a",
    requestId: expect.any(String),
    ids: ["scan-a"],
    expectedVersions: [{ id: "scan-a", version: 1 }],
    reason: "Duplicate ticket",
  });
  expect(screen.queryByText("FO001")).not.toBeInTheDocument();
  expect(await screen.findByText("Archived 1 record")).toBeInTheDocument();
  // A confirmed archive leaves no pending marker.
  expect(screen.queryByText(/may have completed/)).toBeNull();
  expect(JSON.stringify({ ...localStorage })).not.toMatch(
    /fg-job-scan-archive-pending/,
  );
  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() =>
    expect(mocks.restoreScans).toHaveBeenCalledWith({
      warehouseId: "warehouse-a",
      requestId: expect.any(String),
      ids: ["scan-a"],
      expectedVersions: [{ id: "scan-a", version: 2 }],
    }),
  );
  expect(await screen.findByText("FO001")).toBeInTheDocument();
  expect(screen.queryByText("Archived 1 record")).not.toBeInTheDocument();
  expect(mocks.deleteScans).not.toHaveBeenCalled();
});

it("keeps a lost archive discoverable after its rows leave and the page remounts, without storing job data", async () => {
  const user = userEvent.setup();
  // The archive commits, then its response is lost.
  mocks.archiveScans.mockImplementationOnce(async ({ ids }) => {
    mocks.archived.push(
      ...mocks.records
        .filter((record) => ids.includes(record.id))
        .map((record) => ({ ...record, version: record.version + 1 })),
    );
    mocks.records = mocks.records.filter((record) => !ids.includes(record.id));
    throw new Error("connection lost");
  });
  const first = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
  });
  await user.click(
    screen.getByRole("button", { name: "Archive record FO001" }),
  );
  const dialog = within(
    screen.getByRole("dialog", { name: "Archive 1 scanned record?" }),
  );
  await user.type(
    dialog.getByRole("textbox", { name: "Reason (optional)" }),
    "Private note",
  );
  await user.click(dialog.getByRole("button", { name: "Archive" }));
  await waitFor(() => expect(mocks.archiveScans).toHaveBeenCalledOnce());
  first.unmount();
  renderWithIntl(<JobScanRecordsScreen />, { locale: "en", workspace: false });
  expect(
    await screen.findByText(
      /An archive of 1 record from this device may have completed/,
    ),
  ).toBeInTheDocument();
  // The durable request identity is stored for this user and warehouse
  // only as a digest; no reason, job number or record ID is persisted.
  const stored = JSON.stringify({ ...localStorage });
  expect(stored).toMatch(/fg-requests:fg-job-scan-records:user-a:warehouse-a/);
  expect(stored).toMatch(/ARCHIVE:[0-9a-f]{64}/);
  expect(stored).not.toMatch(/Private note|FO001|"scan-a"|\\"scan-a/);
  await user.click(
    screen.getByRole("button", { name: "Check archived records" }),
  );
  expect(await screen.findByText("FO001")).toBeInTheDocument();
});

it("binds an archive's durable request to its exact reason without storing the reason text", async () => {
  const user = userEvent.setup();
  mocks.archiveScans.mockRejectedValueOnce(new Error("connection lost"));
  renderWithIntl(<JobScanRecordsScreen />, { locale: "en", workspace: false });
  const archive = async (reason: string) => {
    await user.click(
      screen.getByRole("button", { name: "Archive record FO001" }),
    );
    const dialog = within(
      screen.getByRole("dialog", { name: "Archive 1 scanned record?" }),
    );
    await user.type(
      dialog.getByRole("textbox", { name: "Reason (optional)" }),
      reason,
    );
    await user.click(dialog.getByRole("button", { name: "Archive" }));
    return dialog;
  };
  const first = await archive("Secret reason one");
  await waitFor(() => expect(mocks.archiveScans).toHaveBeenCalledOnce());
  // The attempted reason is locked for retry.
  expect(
    first.getByRole("textbox", { name: "Reason (optional)" }),
  ).toBeDisabled();
  await user.click(first.getByRole("button", { name: "Cancel" }));
  await archive("Another reason");
  await waitFor(() => expect(mocks.archiveScans).toHaveBeenCalledTimes(2));
  const [a, b] = mocks.archiveScans.mock.calls.map(
    ([args]) => args,
  ) as unknown as {
    requestId: string;
    reason: string;
  }[];
  expect(a!.reason).toBe("Secret reason one");
  expect(b!.reason).toBe("Another reason");
  expect(b!.requestId).not.toBe(a!.requestId);
  expect(JSON.stringify({ ...localStorage })).not.toMatch(/reason/i);
});

it("recovers an archive whose response was lost after its rows left the live list, keeping exact Undo", async () => {
  const user = userEvent.setup();
  // The write commits, then the response is lost.
  mocks.archiveScans.mockImplementationOnce(async ({ ids }) => {
    mocks.archived.push(
      ...mocks.records
        .filter((record) => ids.includes(record.id))
        .map((record) => ({ ...record, version: record.version + 1 })),
    );
    mocks.records = mocks.records.filter((record) => !ids.includes(record.id));
    throw new Error("connection lost");
  });
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  await user.click(
    screen.getByRole("button", { name: "Archive record FO001" }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Archive 1 scanned record?",
  });
  await user.click(within(dialog).getByRole("button", { name: "Archive" }));
  await waitFor(() => expect(mocks.archiveScans).toHaveBeenCalledOnce());
  view.rerender(<JobScanRecordsScreen />);
  // The rows are gone from the live list, but the pinned command remains.
  await waitFor(() => expect(screen.queryByText("FO001")).toBeNull());
  expect(
    await within(dialog).findByText(/Confirm again to resend the same/),
  ).toBeInTheDocument();
  const retry = within(dialog).getByRole("button", { name: "Archive" });
  expect(retry).toBeEnabled();
  mocks.archiveScans.mockResolvedValueOnce(writeSuccess("scan-a"));
  await user.click(retry);
  await waitFor(() => expect(mocks.archiveScans).toHaveBeenCalledTimes(2));
  expect(mocks.archiveScans.mock.calls[1]![0]).toEqual(
    mocks.archiveScans.mock.calls[0]![0],
  );
  expect(await screen.findByText("Archived 1 record")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() =>
    expect(mocks.restoreScans).toHaveBeenCalledWith(
      expect.objectContaining({
        ids: ["scan-a"],
        expectedVersions: [{ id: "scan-a", version: 2 }],
      }),
    ),
  );
});

it("restores and permanently deletes only from the archived view, and Back returns to live records", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan/records",
  );
  const stop = trackAppHistory();
  const user = userEvent.setup();
  try {
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    for (const job of ["FO001", "FO003"]) {
      await user.click(
        screen.getByRole("button", { name: `Archive record ${job}` }),
      );
      await user.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Archive",
        }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    await user.click(screen.getByRole("button", { name: "Archived records" }));
    expect(
      await screen.findByRole("heading", { name: "Archived records" }),
    ).toBeInTheDocument();
    expect(mocks.listCalls.at(-1)).toMatchObject({ archived: true });
    expect(screen.queryByRole("group", { name: "Record status" })).toBeNull();
    // Archived rows are read-only: no location or correction actions.
    expect(
      screen.queryByRole("button", { name: /Set location for FO00/ }),
    ).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Restore record FO001" }),
    );
    await waitFor(() =>
      expect(mocks.restoreScans).toHaveBeenCalledWith({
        warehouseId: "warehouse-a",
        requestId: expect.any(String),
        ids: ["scan-a"],
        expectedVersions: [{ id: "scan-a", version: 2 }],
      }),
    );
    await user.click(
      screen.getByRole("button", { name: "Delete record FO003 permanently" }),
    );
    const purge = screen.getByRole("dialog", {
      name: "Delete 1 scanned record?",
    });
    await user.click(
      within(purge).getByRole("button", { name: "Delete permanently" }),
    );
    // The archived-only purge carries the reviewed archived version.
    await waitFor(() =>
      expect(mocks.purgeScans).toHaveBeenCalledWith({
        warehouseId: "warehouse-a",
        requestId: expect.any(String),
        ids: ["scan-c"],
        expectedVersions: [{ id: "scan-c", version: 2 }],
      }),
    );
    expect(mocks.deleteScans).not.toHaveBeenCalled();
    act(() => window.history.back());
    expect(
      await screen.findByRole("group", { name: "Record status" }),
    ).toBeInTheDocument();
    expect(screen.getByText("FO001")).toBeInTheDocument();
  } finally {
    stop();
  }
});

it("keeps the selection count, remedy and Clear in one strip", async () => {
  const user = userEvent.setup();
  renderWithIntl(<JobScanRecordsScreen />, { locale: "en", workspace: false });
  await user.click(
    screen.getByRole("checkbox", { name: "Select all on this page" }),
  );
  const strip = within(
    screen.getByRole("toolbar", { name: "Actions for selected records" }),
  );
  expect(strip.getByText("2 selected on this page")).toBeInTheDocument();
  const buttons = strip
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label") ?? button.textContent);
  // Remediation is the last, primary action; delete is never first.
  expect(buttons.at(-1)).toBe("Set location for 2 records");
  expect(buttons).toContain("Archive 2 selected records");
  await user.click(strip.getByRole("button", { name: "Clear" }));
  expect(
    screen.queryByRole("toolbar", { name: "Actions for selected records" }),
  ).toBeNull();
  expect(
    screen.getByRole("checkbox", { name: "Select all on this page" }),
  ).not.toBeChecked();
});

it("summarizes a mixed remap by previous location with exact totals", async () => {
  const user = userEvent.setup();
  renderWithIntl(<JobScanRecordsScreen />, { locale: "en", workspace: false });
  await user.click(screen.getByRole("button", { name: "All" }));
  await user.click(
    await screen.findByRole("checkbox", { name: "Select all on this page" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Set location for 3 records" }),
  );
  const picker = screen.getByRole("dialog", {
    name: "Set location for selected",
  });
  await user.click(within(picker).getByRole("button", { name: /ZONE-A/ }));
  const review = within(
    screen.getByRole("dialog", {
      name: "Review location change for 3 tickets",
    }),
  );
  expect(review.getByText("Assign 3 tickets to")).toBeInTheDocument();
  // The destination appears once, not once per ticket.
  expect(review.getAllByText("ZONE-A")).toHaveLength(1);
  const groups = review
    .getAllByRole("group")
    .map((group) => group.querySelector("summary")?.textContent);
  expect(groups).toEqual(["From Dock2 tickets", "From F1-L11 ticket"]);
  for (const order of ["FO001", "FO002", "FO003"])
    expect(review.getByText(order)).toBeInTheDocument();
  expect(
    review.getByRole("button", { name: "Change 3 tickets" }),
  ).toBeEnabled();
});

it("successful location remap consumes review and picker before the next native Back", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan/records?filter=keep#rows",
  );
  const user = userEvent.setup();
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
  });
  try {
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(
      screen.getByRole("button", { name: "Set location for 1 record" }),
    );
    await user.click(screen.getByRole("button", { name: /ZONE-A/ }));
    await user.click(screen.getByRole("button", { name: "Change 1 ticket" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: /Review location change/ }),
      ).toBeNull(),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Set location" })).toBeNull(),
    );
    await waitFor(() => expect(window.location.search).toBe("?filter=keep"));
    expect(window.location.hash).toBe("#rows");
    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname).toBe("/en/finished-goods/scan"),
    );
    expect(window.location.search + window.location.hash).toBe(
      "?origin=kept#scanner",
    );
  } finally {
    view.unmount();
    stop();
  }
});

it("links a ticket only after an explicit batch choice, and native Back closes the link Dialog before leaving", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan/records?filter=keep#rows",
  );
  const user = userEvent.setup();
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  const open = async () => {
    await user.click(
      screen.getByRole("button", { name: "Actions for record FO001" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Link to product or batch" }),
    );
    return screen.findByRole("dialog", {
      name: "Link FO001 to finished goods",
    });
  };
  try {
    // Back closes the Dialog only; the ledger keeps its query and hash.
    await open();
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: /to finished goods/ }),
      ).toBeNull(),
    );
    expect(window.location.pathname).toBe("/en/finished-goods/scan/records");
    expect(window.location.hash).toBe("#rows");
    // Nothing links without a confirmed choice.
    const dialog = within(await open());
    expect(dialog.getByRole("button", { name: "Link" })).toBeDisabled();
    expect(dialog.getByText("Lot matches Job No.")).toBeInTheDocument();
    await user.click(dialog.getByRole("radio", { name: /Batch of PRODUCT-A/ }));
    // A live refresh of the ticket retires the reviewed choice.
    mocks.linkVersion = 2;
    view.rerender(<JobScanRecordsScreen />);
    expect(
      await dialog.findByText(/changed after you chose/),
    ).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Link" })).toBeDisabled();
    expect(mocks.link).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("radio", { name: /Batch of PRODUCT-A/ }));
    await user.click(dialog.getByRole("button", { name: "Link" }));
    await waitFor(() =>
      expect(mocks.link).toHaveBeenCalledWith({
        warehouseId: "warehouse-a",
        jobScanId: "scan-a",
        expectedVersion: 2,
        productId: "product-a",
        batchId: "batch-a",
        expectedProductUpdatedAt: 10,
        expectedBatchUpdatedAt: 20,
        expectedProductName: "Tray",
        expectedBatchRevision: 1,
        expectedBatchLot: "FO001",
        expectedBatchStatus: "CREATED",
        requestId: expect.any(String),
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: /to finished goods/ }),
      ).toBeNull(),
    );
    // Completion consumed the Dialog entry: the next Back leaves the page.
    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname).toBe("/en/finished-goods/scan"),
    );
  } finally {
    view.unmount();
    stop();
  }
});

it("keeps a link choice retired after its candidate disappears and returns or changes in place, until it is chosen again", async () => {
  const user = userEvent.setup();
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  await user.click(
    screen.getByRole("button", { name: "Actions for record FO001" }),
  );
  await user.click(
    await screen.findByRole("menuitem", { name: "Link to product or batch" }),
  );
  const dialog = within(
    await screen.findByRole("dialog", { name: "Link FO001 to finished goods" }),
  );
  const pick = () =>
    user.click(dialog.getByRole("radio", { name: /Batch of PRODUCT-A/ }));
  const retired = async () => {
    expect(
      await dialog.findByText(/changed after you chose/),
    ).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Link" })).toBeDisabled();
  };
  await pick();
  expect(dialog.getByRole("button", { name: "Link" })).toBeEnabled();
  // The batch disappears at the same ticket revision…
  mocks.linkBatches = [];
  view.rerender(<JobScanRecordsScreen />);
  await retired();
  // …and returns unchanged: the choice is not revived silently.
  mocks.linkBatches = [linkBatch()];
  view.rerender(<JobScanRecordsScreen />);
  await retired();
  await pick();
  expect(dialog.getByRole("button", { name: "Link" })).toBeEnabled();
  // Same batch ID and timestamp, changed revision only: retired.
  mocks.linkBatches = [linkBatch({ revision: 2 })];
  view.rerender(<JobScanRecordsScreen />);
  await retired();
  await pick();
  // Same batch ID, changed lot and revision: retired again.
  mocks.linkBatches = [
    linkBatch({ lot: "OTHER-LOT", updatedAt: 21, revision: 3 }),
  ];
  view.rerender(<JobScanRecordsScreen />);
  await retired();
  expect(mocks.link).not.toHaveBeenCalled();
  await pick();
  await user.click(dialog.getByRole("button", { name: "Link" }));
  await waitFor(() =>
    expect(mocks.link).toHaveBeenCalledWith(
      expect.objectContaining({
        batchId: "batch-a",
        expectedProductUpdatedAt: 10,
        expectedBatchUpdatedAt: 21,
        expectedBatchRevision: 3,
        expectedBatchLot: "OTHER-LOT",
      }),
    ),
  );
});

it.each([
  [
    "en",
    /^Batch of PRODUCT-A · lot none · qty 50 · ref atch-1$/,
    /^Batch of PRODUCT-A · lot none · qty 100 · ref atch-2$/,
  ],
  [
    "th",
    /^ล็อตของ PRODUCT-A · ล็อต ไม่มี · จำนวน 50 · อ้างอิง atch-1$/,
    /^ล็อตของ PRODUCT-A · ล็อต ไม่มี · จำนวน 100 · อ้างอิง atch-2$/,
  ],
] as const)(
  "names same-SKU batches without a lot apart by quantity and reference (%s)",
  async (locale, fifty, hundred) => {
    mocks.linkBatches = [
      linkBatch({
        batchId: "batch-1",
        lot: undefined,
        lotMatches: false,
        totalQuantity: 50,
      }),
      linkBatch({
        batchId: "batch-2",
        lot: undefined,
        lotMatches: false,
        totalQuantity: 100,
      }),
    ];
    const user = userEvent.setup();
    renderWithIntl(<JobScanRecordsScreen />, {
      locale,
      workspace: false,
      preserveProviders: true,
    });
    const copy = messagesFor(locale).JobScan;
    await user.click(
      screen.getByRole("button", {
        name: copy.recordActions.replace("{job}", "FO001"),
      }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: copy.link.menu }),
    );
    const dialog = within(await screen.findByRole("dialog"));
    const batches = [
      dialog.getByRole("radio", { name: fifty }),
      dialog.getByRole("radio", { name: hundred }),
    ];
    expect(
      new Set(batches.map((radio) => radio.closest("label")!.textContent)).size,
    ).toBe(2);
  },
);

it("shows an unavailable alert instead of spinning when link candidates return null for an archived ticket", async () => {
  mocks.linkCandidatesNull = true;
  const user = userEvent.setup();
  renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  await user.click(
    screen.getByRole("button", { name: "Actions for record FO001" }),
  );
  await user.click(
    await screen.findByRole("menuitem", { name: "Link to product or batch" }),
  );
  const dialog = within(
    await screen.findByRole("dialog", { name: "Link FO001 to finished goods" }),
  );
  expect(dialog.getByRole("alert")).toBeInTheDocument();
  expect(dialog.queryByRole("status")).toBeNull();
});

it("native Back dismisses the row actions menu before leaving, and a menu handoff leaves no dead entry", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan/records?filter=keep#rows",
  );
  const user = userEvent.setup();
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
  });
  const atRecords = () => {
    expect(window.location.pathname).toBe("/en/finished-goods/scan/records");
    expect(new URLSearchParams(window.location.search).get("filter")).toBe(
      "keep",
    );
    expect(window.location.hash).toBe("#rows");
  };
  try {
    const trigger = screen.getByRole("button", {
      name: "Actions for record FO001",
    });
    // 1. Back with the menu open dismisses only the menu.
    await user.click(trigger);
    expect(await screen.findByRole("menu")).toBeVisible();
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    atRecords();
    // 2. A handoff consumes the menu entry before the Dialog opens; Close
    //    returns focus to the trigger and the next Back leaves the page.
    await user.click(trigger);
    await user.click(
      await screen.findByRole("menuitem", { name: "Change location" }),
    );
    const picker = await screen.findByRole("dialog", { name: "Set location" });
    await user.click(within(picker).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(picker).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    atRecords();
    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname).toBe("/en/finished-goods/scan"),
    );
    expect(window.location.search + window.location.hash).toBe(
      "?origin=kept#scanner",
    );
  } finally {
    view.unmount();
    stop();
  }
});

it("successful deletion consumes confirmation before the next native Back without a stale pending prompt", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan/records?filter=keep#rows",
  );
  const user = userEvent.setup();
  let finish!: (value: ReturnType<typeof writeSuccess>) => void;
  mocks.archiveScans.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = renderWithIntl(
    <NavigationGuardProvider>
      <JobScanRecordsScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  try {
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(
      screen.getByRole("button", { name: "Archive 1 selected record" }),
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Archive",
      }),
    );
    await waitFor(() => expect(mocks.archiveScans).toHaveBeenCalledOnce());
    await act(async () => {
      mocks.records = mocks.records.filter((record) => record.id !== "scan-a");
      finish(writeSuccess("scan-a"));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(window.location.search + window.location.hash).toBe(
        "?filter=keep#rows",
      ),
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/en/finished-goods/scan?origin=kept#scanner"),
    );
  } finally {
    view.unmount();
    stop();
  }
});

it("retries the immutable reviewed location command after response loss and advanced record versions", async () => {
  const user = userEvent.setup();
  mocks.assign.mockRejectedValueOnce(
    new Error("Response lost after location changes committed"),
  );
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  await user.click(
    screen.getByRole("checkbox", { name: "Select all on this page" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Set location for 2 records" }),
  );
  await user.click(screen.getByRole("button", { name: /ZONE-A/ }));
  await user.click(screen.getByRole("button", { name: "Change 2 tickets" }));
  await waitFor(() => expect(mocks.assign).toHaveBeenCalledOnce());
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Retry location change" }),
    ).toBeEnabled(),
  );
  const original = mocks.assign.mock.calls[0]![0];
  mocks.records = mocks.records.map((record) => ({
    ...record,
    version: record.version + 1,
  }));
  view.rerender(<JobScanRecordsScreen />);
  await user.click(
    screen.getByRole("button", { name: "Retry location change" }),
  );
  await waitFor(() => expect(mocks.assign).toHaveBeenCalledTimes(2));
  expect(mocks.assign.mock.calls[1]![0]).toEqual(original);
  expect(original.expectedVersions).toEqual([
    { id: "scan-a", version: 1 },
    { id: "scan-c", version: 1 },
  ]);
  // The successful retry also completes two asynchronous native traversals.
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: /Set location/ })).toBeNull(),
  );
  await waitFor(() =>
    expect(
      [...new URLSearchParams(window.location.search).keys()].some((key) =>
        key.startsWith("overlay"),
      ),
    ).toBe(false),
  );
});

it("opens the location Dialog from a row pencil button, shows Thai/English context, and restores focus on Cancel", async () => {
  const user = userEvent.setup();
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
  });
  await user.click(screen.getByRole("button", { name: "All" }));
  const pencil = screen.getByRole("button", {
    name: "Change location for FO002",
  });
  await user.click(pencil);
  const dialog = screen.getByRole("dialog", { name: "Change location" });
  expect(dialog).toHaveTextContent("FO002");
  expect(dialog).toHaveTextContent("Current · F1-L1");
  expect(
    within(dialog).getByRole("textbox", { name: "Search location" }),
  ).toHaveFocus();
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  await waitFor(() => expect(pencil).toHaveFocus());

  // Closing via the actions menu restores focus to the menu trigger.
  const actionsTrigger = screen.getByRole("button", {
    name: "Actions for record FO001",
  });
  await user.click(actionsTrigger);
  await user.click(screen.getByRole("menuitem", { name: "Change location" }));
  const setDialog = await screen.findByRole("dialog", { name: "Set location" });
  await user.click(within(setDialog).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(setDialog).not.toBeInTheDocument());
  await waitFor(() => expect(actionsTrigger).toHaveFocus());
  view.unmount();

  renderWithIntl(<JobScanRecordsScreen />, {
    locale: "th",
    workspace: false,
  });
  await user.click(screen.getByRole("button", { name: "ระบุตำแหน่ง FO001" }));
  const thDialog = screen.getByRole("dialog", { name: "ระบุตำแหน่ง" });
  expect(thDialog).toHaveTextContent("FO001");
  expect(thDialog).toHaveTextContent("ปัจจุบัน · Dock");
});

it("native Forward reopens Location assignment without duplicate entries after Back", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan/records?filter=keep#rows",
  );
  const user = userEvent.setup();
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
  });
  try {
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(
      screen.getByRole("button", { name: "Set location for 1 record" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Set location" }),
      ).toBeVisible(),
    );
    const openSearch = window.location.search;
    const openLength = window.history.length;
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Set location" })).toBeNull(),
    );
    act(() => window.history.forward());
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Set location" }),
      ).toBeVisible(),
    );
    expect(window.location.search).toBe(openSearch);
    expect(window.history.length).toBe(openLength);
  } finally {
    view.unmount();
    stop();
  }
});

it("restores location review on Forward and keeps Back ordered through the picker", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan/records?filter=keep#rows",
  );
  const user = userEvent.setup();
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
  });
  try {
    await user.click(
      screen.getByRole("button", { name: "Set location for FO001" }),
    );
    const picker = screen.getByRole("dialog", { name: "Set location" });
    await user.click(within(picker).getByRole("button", { name: /ZONE-A/ }));
    const review = screen.getByRole("dialog", {
      name: "Review location change for 1 ticket",
    });
    expect(review).toHaveTextContent(/to ZONE-A.*From Dock/);
    const reviewSearch = window.location.search;
    const historyLength = window.history.length;
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", {
          name: "Review location change for 1 ticket",
        }),
      ).toBeNull(),
    );
    expect(screen.getByRole("dialog", { name: "Set location" })).toBeVisible();
    act(() => window.history.forward());
    expect(
      await screen.findByRole("dialog", {
        name: "Review location change for 1 ticket",
      }),
    ).toHaveTextContent(/to ZONE-A.*From Dock/);
    expect(window.location.search).toBe(reviewSearch);
    expect(window.history.length).toBe(historyLength);
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Set location" }),
      ).toBeVisible(),
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Set location" })).toBeNull(),
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/en/finished-goods/scan?origin=kept#scanner"),
    );
  } finally {
    view.unmount();
    stop();
  }
});

it.each(["Cancel", "Close", "Escape"])(
  "explicit %s retires location review before Forward and the next Back",
  async (dismiss) => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/finished-goods/scan?origin=kept#scanner",
    );
    const stop = trackAppHistory();
    window.history.pushState(
      {},
      "",
      "/en/finished-goods/scan/records?filter=keep#rows",
    );
    const user = userEvent.setup();
    const view = renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    try {
      await user.click(
        screen.getByRole("button", { name: "Set location for FO001" }),
      );
      const picker = screen.getByRole("dialog", { name: "Set location" });
      const pickerSearch = window.location.search;
      await user.click(within(picker).getByRole("button", { name: /ZONE-A/ }));
      const review = within(
        screen.getByRole("dialog", {
          name: "Review location change for 1 ticket",
        }),
      );
      if (dismiss === "Escape") await user.keyboard("{Escape}");
      else await user.click(review.getByRole("button", { name: dismiss }));
      await waitFor(() => expect(window.location.search).toBe(pickerSearch));
      await act(async () => {
        const visited = new Promise<void>((resolve) =>
          window.addEventListener("popstate", () => resolve(), { once: true }),
        );
        window.history.forward();
        await visited;
      });
      await waitFor(() => expect(window.location.search).toBe(pickerSearch));
      expect(
        screen.getByRole("dialog", { name: "Set location" }),
      ).toBeVisible();
      expect(mocks.assign).not.toHaveBeenCalled();
      act(() => window.history.back());
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "Set location" }),
        ).toBeNull(),
      );
      act(() => window.history.back());
      await waitFor(() =>
        expect(
          window.location.pathname +
            window.location.search +
            window.location.hash,
        ).toBe("/en/finished-goods/scan?origin=kept#scanner"),
      );
    } finally {
      view.unmount();
      stop();
    }
  },
);

it("nested QR and Photo AI Back flows dismiss in order inside the location picker Dialog", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan/records?filter=keep#rows",
  );
  const user = userEvent.setup();
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
  });
  try {
    await user.click(
      screen.getByRole("button", { name: "Set location for FO001" }),
    );
    const picker = screen.getByRole("dialog", { name: "Set location" });
    await user.click(within(picker).getByRole("button", { name: "Scan code" }));
    const camera = await screen.findByRole("dialog", { name: "Scan code" });
    expect(camera).toHaveAttribute("data-camera-dialog", "true");
    await user.click(
      within(camera).getByRole("button", {
        name: "Read barcode photo with AI",
      }),
    );
    const ai = await screen.findByRole("dialog", {
      name: "Read a location label",
    });
    expect(ai).toHaveAttribute("data-camera-dialog", "true");
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Read a location label" }),
      ).toBeNull(),
    );
    expect(
      within(screen.getByRole("dialog", { name: "Scan code" })).getByRole(
        "button",
        { name: "Scan test location" },
      ),
    ).toBeVisible();
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Scan code" })).toBeNull(),
    );
    expect(picker).toBeVisible();
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Set location" })).toBeNull(),
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/en/finished-goods/scan?origin=kept#scanner"),
    );
  } finally {
    view.unmount();
    stop();
  }
});

it("closing the nested QR camera and cancelling the picker consumes both overlays before the next Back", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan/records?filter=keep#rows",
  );
  const user = userEvent.setup();
  const view = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
  });
  try {
    await user.click(
      screen.getByRole("button", { name: "Set location for FO001" }),
    );
    const picker = screen.getByRole("dialog", { name: "Set location" });
    await user.click(within(picker).getByRole("button", { name: "Scan code" }));
    const camera = await screen.findByRole("dialog", { name: "Scan code" });
    await user.click(
      within(camera).getByRole("button", { name: "Close camera" }),
    );
    await waitFor(() => expect(camera).not.toBeInTheDocument());
    await user.click(within(picker).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Set location" })).toBeNull(),
    );
    await waitFor(() =>
      expect(window.location.search + window.location.hash).toBe(
        "?filter=keep#rows",
      ),
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/en/finished-goods/scan?origin=kept#scanner"),
    );
  } finally {
    view.unmount();
    stop();
  }
});

it("dirty location registration inside the picker Dialog guards Cancel and Back before discarding", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan/records?filter=keep#rows",
  );
  const user = userEvent.setup();
  const view = renderWithIntl(
    <NavigationGuardProvider>
      <JobScanRecordsScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  try {
    await user.click(
      screen.getByRole("button", { name: "Set location for FO001" }),
    );
    const picker = screen.getByRole("dialog", { name: "Set location" });
    await user.click(within(picker).getByRole("button", { name: "Scan code" }));
    const camera = await screen.findByRole("dialog", { name: "Scan code" });
    await user.click(
      within(camera).getByRole("button", { name: "Scan test location" }),
    );
    await user.click(
      await within(picker).findByRole("button", { name: "Add location" }),
    );
    const nameInput = await within(picker).findByRole("textbox", {
      name: "Display name (optional)",
    });
    await user.type(nameInput, "North dock");

    // Native Back guards the dirty registration form and Keep editing retains it.
    act(() => window.history.back());
    await screen.findByRole("dialog", { name: "Discard changes?" });
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(
      screen.getByRole("textbox", { name: "Display name (optional)" }),
    ).toHaveValue("North dock");

    // Clicking the outer Dialog's Close button also guards the dirty registration draft.
    await user.click(
      within(screen.getByRole("dialog", { name: "Set location" })).getByRole(
        "button",
        { name: "Close" },
      ),
    );
    await screen.findByRole("dialog", { name: "Discard changes?" });
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Set location" })).toBeNull(),
    );
    await waitFor(() =>
      expect(window.location.search + window.location.hash).toBe(
        "?filter=keep#rows",
      ),
    );
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/en/finished-goods/scan?origin=kept#scanner"),
    );
  } finally {
    view.unmount();
    stop();
  }
});

it.each(["while open", "after Back"])(
  "retires the location picker when a live update removes its target %s",
  async (removal) => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/finished-goods/scan?origin=kept#scanner",
    );
    const stop = trackAppHistory();
    window.history.pushState(
      {},
      "",
      "/en/finished-goods/scan/records?filter=keep#rows",
    );
    const user = userEvent.setup();
    const view = renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    try {
      await user.click(
        screen.getByRole("button", { name: "Set location for FO001" }),
      );
      expect(
        screen.getByRole("dialog", { name: "Set location" }),
      ).toBeInTheDocument();
      if (removal === "after Back") {
        act(() => window.history.back());
        await waitFor(() =>
          expect(
            screen.queryByRole("dialog", { name: "Set location" }),
          ).toBeNull(),
        );
      }
      mocks.records = originalRecords.filter(
        (record) => record.id !== "scan-a",
      );
      view.rerender(<JobScanRecordsScreen />);
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "Set location" }),
        ).toBeNull(),
      );
      await waitFor(() =>
        expect(window.location.search + window.location.hash).toBe(
          "?filter=keep#rows",
        ),
      );
      await act(async () => {
        const visited = new Promise<void>((resolve) =>
          window.addEventListener("popstate", () => resolve(), { once: true }),
        );
        window.history.forward();
        await visited;
      });
      await waitFor(() =>
        expect(window.location.search + window.location.hash).toBe(
          "?filter=keep#rows",
        ),
      );
      expect(screen.queryByRole("dialog", { name: "Set location" })).toBeNull();
      act(() => window.history.back());
      await waitFor(() =>
        expect(
          window.location.pathname +
            window.location.search +
            window.location.hash,
        ).toBe("/en/finished-goods/scan?origin=kept#scanner"),
      );
    } finally {
      view.unmount();
      stop();
    }
  },
);

it("remounting the records screen retires an open location picker Dialog cleanly", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan/records?filter=keep#rows",
  );
  const user = userEvent.setup();
  const first = renderWithIntl(<JobScanRecordsScreen />, {
    locale: "en",
    workspace: false,
  });
  let second: ReturnType<typeof renderWithIntl> | undefined;
  try {
    await user.click(
      screen.getByRole("button", { name: "Set location for FO001" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Set location" }),
    ).toBeInTheDocument();
    first.unmount();
    second = renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await waitFor(() =>
      expect(window.location.search + window.location.hash).toBe(
        "?filter=keep#rows",
      ),
    );
    expect(screen.queryByRole("dialog", { name: "Set location" })).toBeNull();
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/en/finished-goods/scan?origin=kept#scanner"),
    );
  } finally {
    second?.unmount();
    stop();
  }
});

it("keeps linked job scan records in their warehouse, URL and Back/Forward when the shared selection changes", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?warehouseId=warehouse-b",
  );
  window.history.pushState(
    { appNavigationIndex: 1 },
    "",
    "/en/finished-goods/scan/records?warehouseId=warehouse-b",
  );
  mocks.extraWarehouses = [
    { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
  ];
  const view = renderWithIntl(
    <JobScanRecordsScreen requestedWarehouseId="warehouse-b" />,
    { locale: "en", workspace: false, preserveProviders: true },
  );
  expect(mocks.selectWarehouse).not.toHaveBeenCalled();
  expect(screen.getByTestId("scoped-warehouse")).toHaveTextContent(
    "Working in WH-B · Warehouse B",
  );
  expect(mocks.listCalls.at(-1)).toMatchObject({ warehouseId: "warehouse-b" });

  mocks.listCalls = [];
  mocks.warehouseId = "warehouse-c";
  view.rerender(<JobScanRecordsScreen requestedWarehouseId="warehouse-b" />);
  expect(window.location.search).toBe("?warehouseId=warehouse-b");
  expect(
    mocks.listCalls.filter(
      (args) =>
        (args as { warehouseId?: string }).warehouseId !== "warehouse-b",
    ),
  ).toEqual([]);
  expect(mocks.selectWarehouse).not.toHaveBeenCalled();
  view.unmount();

  act(() => window.history.back());
  await waitFor(() =>
    expect(window.location.pathname + window.location.search).toBe(
      "/en/finished-goods/scan?warehouseId=warehouse-b",
    ),
  );
  act(() => window.history.forward());
  await waitFor(() =>
    expect(window.location.search).toBe("?warehouseId=warehouse-b"),
  );
  mocks.listCalls = [];
  renderWithIntl(<JobScanRecordsScreen requestedWarehouseId="warehouse-b" />, {
    locale: "en",
    workspace: false,
  });
  expect(mocks.listCalls.at(-1)).toMatchObject({ warehouseId: "warehouse-b" });
});

it("keeps a linked warehouse with the ledger state, through criteria changes and Back", async () => {
  // The combined shape a saved receipt or record search opens.
  const user = userEvent.setup();
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?warehouseId=warehouse-b",
  );
  const stop = trackAppHistory();
  const opened = `/en${jobScanRecordSearchPath("warehouse-b", "FO00")}`;
  window.history.pushState({}, "", opened);
  mocks.extraWarehouses = [
    { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
  ];
  try {
    renderWithIntl(
      <JobScanRecordsScreen requestedWarehouseId="warehouse-b" />,
      {
        locale: "en",
        workspace: false,
        preserveProviders: true,
      },
    );
    await waitFor(() =>
      expect(mocks.listCalls.at(-1)).toMatchObject({
        warehouseId: "warehouse-b",
        search: "FO00",
      }),
    );
    await user.clear(
      screen.getByRole("textbox", { name: /Search Job No/, hidden: true }),
    );
    await waitFor(() =>
      expect(
        JSON.parse(
          new URLSearchParams(window.location.search).get("scans") ?? "{}",
        ),
      ).toMatchObject({ search: "" }),
    );
    expect(new URLSearchParams(window.location.search).get("warehouseId")).toBe(
      "warehouse-b",
    );
    expect(
      mocks.listCalls.filter(
        (args) =>
          (args as unknown) !== "skip" &&
          (args as { warehouseId?: string }).warehouseId !== "warehouse-b",
      ),
    ).toEqual([]);
    expect(mocks.selectWarehouse).not.toHaveBeenCalled();
    // Clearing search creates a query history entry within the ledger.
    act(() => window.history.back());
    await waitFor(() =>
      expect(mocks.listCalls.at(-1)).toMatchObject({
        warehouseId: "warehouse-b",
        search: "FO00",
      }),
    );
    // The next Back leaves for the exact linked origin.
    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname + window.location.search).toBe(
        "/en/finished-goods/scan?warehouseId=warehouse-b",
      ),
    );
  } finally {
    stop();
  }
});

it("header Back from a direct ledger link keeps the linked scanner warehouse", async () => {
  const user = userEvent.setup();
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan/records?warehouseId=warehouse-b",
  );
  mocks.extraWarehouses = [
    { id: "warehouse-b", code: "WH-B", name: "Warehouse B" },
  ];
  mocks.replace.mockClear();
  renderWithIntl(<JobScanRecordsScreen requestedWarehouseId="warehouse-b" />, {
    locale: "en",
    workspace: false,
  });
  await user.click(screen.getByRole("button", { name: "Back" }));
  expect(mocks.replace).toHaveBeenCalledWith(
    "/finished-goods/scan?warehouseId=warehouse-b",
  );
  expect(mocks.selectWarehouse).not.toHaveBeenCalled();
});

it("refuses linked job scan records for a warehouse the member cannot open", () => {
  mocks.listCalls = [];
  renderWithIntl(<JobScanRecordsScreen requestedWarehouseId="warehouse-z" />, {
    locale: "en",
    workspace: false,
  });
  expect(screen.getByTestId("scoped-warehouse-unavailable")).toBeVisible();
  // The header and its Back stay; no records read from another warehouse.
  expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
  expect(mocks.listCalls).toEqual([]);
  expect(mocks.selectWarehouse).not.toHaveBeenCalled();
});

it("hides single-page picker pagination in saved records and preserves multi-page paging, pending locks, Back, and warehouse scope", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/scan?origin=kept#scanner",
  );
  const stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan/records?filter=keep#rows",
  );
  const locationCalls: Record<string, unknown>[] = [];
  let multiPage = false;
  const locationPage = (
    items: {
      locationId: string;
      zoneId: string;
      code: string;
      name: string;
    }[],
    extra: Partial<{ isDone: boolean; continueCursor: string }> = {},
  ) =>
    querySuccess({
      status: "ready",
      isDone: true,
      continueCursor: "",
      ...extra,
      items,
      page: items.map((location) => ({ _id: location.locationId, location })),
    });
  mocks.searchLocations = (args) => {
    locationCalls.push(args);
    if (args.warehouseId === "warehouse-b")
      return locationPage([
        {
          locationId: "loc-wb-1",
          zoneId: "zone-wb-1",
          code: "WB-L1",
          name: "Warehouse B Slot 1",
        },
      ]);
    if (!multiPage)
      return locationPage([
        {
          locationId: "loc-1",
          zoneId: "zone-1",
          code: "F2-L12-3",
          name: "Slot L12-3",
        },
        {
          locationId: "loc-2",
          zoneId: "zone-2",
          code: "F2-L12-4",
          name: "Slot L12-4",
        },
      ]);
    if (args.pageSize === 50)
      return locationPage([
        {
          locationId: "loc-1",
          zoneId: "zone-1",
          code: "ZONE-1",
          name: "Zone 1",
        },
        {
          locationId: "loc-2",
          zoneId: "zone-2",
          code: "ZONE-2",
          name: "Zone 2",
        },
      ]);
    if (args.cursor === "loc-page-2")
      return locationPage([
        {
          locationId: "loc-2",
          zoneId: "zone-2",
          code: "ZONE-2",
          name: "Zone 2",
        },
      ]);
    return locationPage(
      [
        {
          locationId: "loc-1",
          zoneId: "zone-1",
          code: "ZONE-1",
          name: "Zone 1",
        },
      ],
      { isDone: false, continueCursor: "loc-page-2" },
    );
  };

  let finishAssign!: (outcome: ReturnType<typeof writeSuccess>) => void;
  mocks.assign.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishAssign = resolve;
      }),
  );

  const user = userEvent.setup();
  const view = renderWithIntl(
    <NavigationGuardProvider>
      <JobScanRecordsScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false, preserveProviders: true },
  );
  try {
    // 1. Single settled page hides pagination inside the saved-records picker dialog.
    await user.click(
      screen.getByRole("button", { name: "Set location for FO001" }),
    );
    const singleDialog = screen.getByRole("dialog", { name: "Set location" });
    expect(
      within(singleDialog).getByRole("button", { name: /F2-L12-3/ }),
    ).toBeEnabled();
    expect(
      within(singleDialog).getByRole("button", { name: /F2-L12-4/ }),
    ).toBeEnabled();
    expect(
      within(singleDialog).queryByRole("navigation", { name: "Pagination" }),
    ).not.toBeInTheDocument();

    // Native Back still dismisses the picker and preserves the selected row.
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Set location" })).toBeNull(),
    );
    expect(
      screen.getByRole("checkbox", { name: "Select FO001" }),
    ).toBeChecked();

    // 2. Multi-page locations keep pagination, page-size control, and pending-write locks.
    multiPage = true;
    await user.click(
      screen.getByRole("button", { name: "Set location for FO001" }),
    );
    const pagedDialog = screen.getByRole("dialog", { name: "Set location" });
    expect(
      within(pagedDialog).getByRole("navigation", { name: "Pagination" }),
    ).toBeVisible();
    await user.click(
      within(pagedDialog).getByRole("button", { name: "Next page" }),
    );
    expect(
      within(pagedDialog).getByRole("button", { name: /ZONE-2/ }),
    ).toBeEnabled();
    expect(
      within(pagedDialog).getByRole("button", { name: "Previous page" }),
    ).toBeEnabled();
    await user.click(
      within(pagedDialog).getByRole("button", { name: "Previous page" }),
    );
    expect(
      within(pagedDialog).getByRole("button", { name: /ZONE-1/ }),
    ).toBeEnabled();

    // Switching page size to 50 keeps pagination visible even when the larger page is complete.
    await user.click(
      within(pagedDialog).getByRole("combobox", { name: "Records per page" }),
    );
    await user.click(screen.getByRole("option", { name: "50" }));
    expect(locationCalls.at(-1)).toMatchObject({
      warehouseId: "warehouse-a",
      pageSize: 50,
    });
    expect(
      within(pagedDialog).getByRole("navigation", { name: "Pagination" }),
    ).toBeVisible();

    // Switch back to 20 so Next page is enabled, then confirm a pick and verify pending locks it.
    await user.click(
      within(pagedDialog).getByRole("combobox", { name: "Records per page" }),
    );
    await user.click(screen.getByRole("option", { name: "20" }));
    expect(
      within(pagedDialog).getByRole("button", { name: "Next page" }),
    ).toBeEnabled();
    await user.click(
      within(pagedDialog).getByRole("button", { name: /ZONE-1/ }),
    );
    await user.click(screen.getByRole("button", { name: "Change 1 ticket" }));
    expect(
      within(pagedDialog).getByRole("combobox", {
        name: "Records per page",
        hidden: true,
      }),
    ).toBeDisabled();
    expect(
      pagedDialog.querySelector<HTMLButtonElement>(
        'button[aria-label="Next page"]',
      ),
    ).toBeDisabled();
    finishAssign(writeSuccess("scan-a"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Set location" })).toBeNull(),
    );

    // 3. Switching warehouse uses an isolated picker pagination scope with default page size.
    mocks.warehouseId = "warehouse-b";
    locationCalls.length = 0;
    view.rerender(
      <NavigationGuardProvider>
        <JobScanRecordsScreen />
      </NavigationGuardProvider>,
    );
    await user.click(
      screen.getByRole("button", { name: "Set location for FO001" }),
    );
    const otherWarehouseDialog = screen.getByRole("dialog", {
      name: "Set location",
    });
    expect(locationCalls.at(-1)).toMatchObject({
      warehouseId: "warehouse-b",
      pageSize: 20,
    });
    expect(
      within(otherWarehouseDialog).getByRole("button", { name: /WB-L1/ }),
    ).toBeEnabled();
    expect(
      within(otherWarehouseDialog).queryByRole("navigation", {
        name: "Pagination",
      }),
    ).not.toBeInTheDocument();
  } finally {
    view.unmount();
    stop();
  }
});

describe("record list rendering", () => {
  it("re-renders only the toggled row when one record is selected", async () => {
    const user = userEvent.setup();
    mocks.records = Array.from({ length: 30 }, (_, index) => ({
      id: `scan-${index}`,
      factoryOrder: `FO${String(index).padStart(3, "0")}`,
      productBarcodeText: `PRODUCT-${index}`,
      locationText: "Dock",
      mapped: false,
      source: "MANUAL",
      createdAt: 1000 + index,
      version: 1,
    }));
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    const target = await screen.findByRole("checkbox", {
      name: "Select FO007",
    });
    rowRenders.clear();
    await user.click(target);
    expect(target).toBeChecked();
    // Measured before rows were memoized: every row re-rendered (30+).
    expect(rowRenders.get("scan-7")).toBeGreaterThanOrEqual(1);
    const others = [...rowRenders].filter(([id]) => id !== "scan-7");
    expect(others).toEqual([]);
  });
});
