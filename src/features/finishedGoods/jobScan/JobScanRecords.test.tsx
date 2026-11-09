import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as ClerkModule from "@clerk/nextjs";
import { getFunctionName } from "convex/server";
import { axe } from "jest-axe";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearCursorPositions } from "@/hooks/useCursorPagination";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  querySuccess,
  writeFailure,
  writeSuccess,
} from "@tests/fixtures/finished-goods-ui";
import { JobScanRecordsScreen } from "./JobScanRecords";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";

const mocks = vi.hoisted(() => ({
  canManage: true,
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
  assign: vi.fn(),
  resolveLocation: vi.fn(),
  /** Overrides the saved-record query for search and scan tests. */
  listJobScans: null as null | ((args: Record<string, unknown>) => unknown),
  listCalls: [] as Record<string, unknown>[],
}));
const originalRecords = [...mocks.records];

vi.mock("convex/react", () => ({
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref).endsWith(":deleteJobScans")
      ? mocks.deleteScans
      : mocks.assign,
  useConvex: () => ({ query: mocks.resolveLocation }),
  useQuery: (
    ref: Parameters<typeof getFunctionName>[0],
    args: { filter: string; cursor: string | null },
  ) => {
    if (getFunctionName(ref).endsWith(":listJobScanCorrections"))
      return querySuccess({ complete: true, items: [] });
    if (getFunctionName(ref).endsWith(":searchPage"))
      return querySuccess({
        items: [{ zoneId: "zone-a", code: "ZONE-A", name: "Warehouse A" }],
        page: 1,
        pages: 1,
        total: 1,
        status: "ready",
        isDone: true,
      });
    if (mocks.denied) return { ok: false, requestId: "denied-query" };
    mocks.listCalls.push(args);
    if (mocks.listJobScans) return mocks.listJobScans(args);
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
}));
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
    presentation = "default",
  }: {
    onCode: (code: string) => void;
    presentation?: string;
  }) => (
    <button data-presentation={presentation} onClick={() => onCode("ZONE-A")}>
      Scan test location
    </button>
  ),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (warehouseId: string) => ReactNode }) =>
    children("warehouse-a"),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ back: vi.fn() }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  clearCursorPositions();
  mocks.canManage = true;
  mocks.paginated = false;
  mocks.denied = false;
  mocks.listJobScans = null;
  mocks.listCalls = [];
  window.localStorage.clear();
  window.history.replaceState(null, "", "/en/finished-goods/scan/records");
  mocks.assign.mockResolvedValue(writeSuccess("scan-a"));
  mocks.records = [...originalRecords];
  mocks.deleteScans.mockImplementation(async ({ ids }) => {
    mocks.records = mocks.records.filter((record) => !ids.includes(record.id));
    return writeSuccess(ids[0]!);
  });
});

it.each([
  ["en", "Floor\u00a02"],
  ["th", "ชั้น\u00a02"],
] as const)(
  "separates the saved location path for speech in %s",
  (locale, floor) => {
    mocks.listJobScans = () =>
      querySuccess({
        status: "ready",
        scanned: 1,
        items: [
          {
            ...originalRecords[0]!,
            buildingName: "Main warehouse",
            floorNumber: 2,
            locationCode: "ZONE-A",
            locationName: "Cold storage",
          },
        ],
        isDone: true,
        continueCursor: "1",
      });
    renderWithIntl(<JobScanRecordsScreen />, { locale, workspace: false });
    const path = screen.getByText("Main warehouse").closest("p")!;
    expect(
      within(path).getByText(floor.replace("\u00a0", " ")).lastChild
        ?.textContent,
    ).toBe(floor);
    expect(within(path).getByText("Cold storage")).toBeVisible();
    const separators = within(path).getAllByText(",");
    expect(separators).toHaveLength(2);
    for (const separator of separators) {
      expect(separator.closest('[aria-hidden="true"]')).toBeNull();
    }
    expect(screen.getByText("ZONE-A")).toBeVisible();
    expect(mocks.assign).not.toHaveBeenCalled();
  },
);

it.each(["pointer", "keyboard"])(
  "returns the %s-opened correction to its row after Keep, Discard and pristine Cancel before exact native Back",
  async (entry) => {
    const origin = "/en/finished-goods/scan?origin=correction#scanner";
    const current = "/en/finished-goods/scan/records?filter=keep#rows";
    window.history.replaceState({ appNavigationIndex: 0 }, "", origin);
    const stop = trackAppHistory();
    window.history.pushState({}, "", current);
    const user = userEvent.setup();
    const view = renderWithIntl(
      <NavigationGuardProvider>
        <JobScanRecordsScreen />
      </NavigationGuardProvider>,
      { locale: "en", workspace: false },
    );
    try {
      const trigger = screen.getByRole("button", {
        name: "Actions for record FO001",
      });
      const open = async () => {
        if (entry === "keyboard") {
          act(() => trigger.focus());
          await user.keyboard("{Enter}");
          await waitFor(() =>
            expect(
              screen.getByRole("menuitem", { name: "Correct ticket details" }),
            ).toHaveFocus(),
          );
          await user.keyboard("{Enter}");
        } else {
          await user.click(trigger);
          await user.click(
            screen.getByRole("menuitem", { name: "Correct ticket details" }),
          );
        }
        const dialog = await screen.findByRole("dialog", {
          name: "Correct saved job ticket",
        });
        await waitFor(() =>
          expect(
            within(dialog).getByRole("heading", {
              name: "Correct saved job ticket",
            }),
          ).toHaveFocus(),
        );
        return dialog;
      };
      const dialog = await open();
      const part = within(dialog).getByRole("textbox", { name: "Part name" });
      await user.type(part, "Local correction");
      const cancel = within(dialog)
        .getAllByRole("button", { name: "Cancel" })
        .at(-1)!;
      await user.click(cancel);
      await user.click(
        await screen.findByRole("button", { name: "Keep editing" }),
      );
      expect(part).toHaveValue("Local correction");
      await waitFor(() => expect(cancel).toHaveFocus());
      await user.click(cancel);
      await user.click(
        await screen.findByRole("button", {
          name: "Discard changes",
        }),
      );
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      await waitFor(() => expect(trigger).toHaveFocus());
      expect(mocks.assign).not.toHaveBeenCalled();
      expect(mocks.deleteScans).not.toHaveBeenCalled();
      const pristine = await open();
      expect(
        within(pristine).getByRole("textbox", { name: "Part name" }),
      ).toHaveValue("");
      await user.click(
        within(pristine).getAllByRole("button", { name: "Cancel" }).at(-1)!,
      );
      await waitFor(() => expect(pristine).not.toBeInTheDocument());
      await waitFor(() => expect(trigger).toHaveFocus());
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe(current);
      act(() => window.history.back());
      await waitFor(() =>
        expect(
          window.location.pathname +
            window.location.search +
            window.location.hash,
        ).toBe(origin),
      );
    } finally {
      view.unmount();
      stop();
    }
  },
);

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
      screen.queryByRole("button", { name: "Delete 2 selected records" }),
    ).not.toBeInTheDocument();
  });

  it("changes the location of only the record chosen from its actions menu", async () => {
    const user = userEvent.setup();
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(screen.getByRole("checkbox", { name: "Select FO003" }));
    await user.click(
      screen.getByRole("button", { name: "Actions for record FO001" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Change location" }));
    expect(
      screen.getByRole("heading", { name: "Choose a location" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Choose a location" }),
      ).toHaveFocus(),
    );
    expect(
      screen.getByRole("checkbox", { name: "Select FO003" }),
    ).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Select FO003" }));
    expect(
      screen.getByRole("checkbox", { name: "Select FO003" }),
    ).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: /ZONE-A/ }));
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
      screen.queryByRole("button", { name: /Delete.*selected record/ }),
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
      screen.getByRole("button", { name: "Actions for record FO003" }),
    );
    await user.click(
      screen.getByRole("menuitem", { name: "Delete record FO003" }),
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() =>
      expect(mocks.deleteScans).toHaveBeenCalledWith({
        warehouseId: "warehouse-a",
        ids: ["scan-c"],
        requestId: expect.any(String),
      }),
    );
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
      screen.getByRole("button", { name: "Delete 1 selected record" }),
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() =>
      expect(mocks.deleteScans).toHaveBeenCalledWith({
        warehouseId: "warehouse-a",
        ids: ["scan-c"],
        requestId: expect.any(String),
      }),
    );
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
    // Records pager and the picker's always-visible pager are both locked.
    for (const next of document.querySelectorAll<HTMLButtonElement>(
      'button[aria-label="Next page"]',
    ))
      expect(next).toBeDisabled();
    expect(
      screen.getByRole("textbox", {
        name: /Search scanned records/,
        hidden: true,
      }),
    ).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Change 1 ticket" }));
    expect(mocks.assign).toHaveBeenCalledTimes(1);
    finish(writeSuccess("scan-a"));
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Choose a location" }),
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
    // Assignment keeps the default scanner; only Scan job ticket opts in.
    expect(
      screen.getByRole("button", { name: "Scan test location" }),
    ).toHaveAttribute("data-presentation", "default");
    await user.click(
      screen.getByRole("button", { name: "Scan test location" }),
    );
    expect(mocks.resolveLocation).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    finish(location);
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Choose a location" }),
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
      name: "Actions for record FO001",
    });
    await user.click(trigger);
    await user.click(
      screen.getByRole("menuitem", { name: "Delete record FO001" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Delete 1 scanned record?",
    });
    expect(mocks.deleteScans).not.toHaveBeenCalled();
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    await user.tab();
    expect(
      within(dialog).getByRole("button", { name: "Delete" }),
    ).toHaveFocus();
    await user.tab({ shift: true });
    expect(cancel).toHaveFocus();
    expect(await axe(dialog)).toHaveNoViolations();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(mocks.deleteScans).not.toHaveBeenCalled();
    await waitFor(() => expect(trigger).toHaveFocus());

    await user.click(trigger);
    await user.click(
      screen.getByRole("menuitem", { name: "Delete record FO001" }),
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByText("FO001")).not.toBeInTheDocument(),
    );
    expect(mocks.deleteScans).toHaveBeenCalledWith({
      warehouseId: "warehouse-a",
      ids: ["scan-a"],
      requestId: expect.any(String),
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
      screen.getByRole("button", { name: "Delete 2 selected records" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Delete 2 scanned records?",
    });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(mocks.deleteScans).toHaveBeenCalledWith({
      warehouseId: "warehouse-a",
      ids: ["scan-a", "scan-b"],
      requestId: expect.any(String),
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
    mocks.deleteScans.mockResolvedValueOnce(writeFailure("NOT_FOUND"));
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(
      screen.getByRole("button", { name: "Delete 1 selected record" }),
    );
    const dialog = screen.getByRole("dialog");
    const confirm = within(dialog).getByRole("button", {
      name: "Delete",
    });
    await user.click(confirm);
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(within(dialog).getByText("FO001")).toBeVisible();
    expect(screen.getByLabelText("Select FO001")).toBeChecked();
    await user.click(confirm);
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(mocks.deleteScans.mock.calls[0]).toEqual(
      mocks.deleteScans.mock.calls[1],
    );
  });

  it("prevents repeated confirmation and dismissal while deletion is pending", async () => {
    const user = userEvent.setup();
    let finish!: (outcome: ReturnType<typeof writeSuccess>) => void;
    mocks.deleteScans.mockImplementationOnce(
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
      screen.getByRole("button", { name: "Actions for record FO001" }),
    );
    await user.click(
      screen.getByRole("menuitem", { name: "Delete record FO001" }),
    );
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(
      within(dialog).getByRole("button", { name: "Deleting…" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(dialog).toBeInTheDocument();
    expect(mocks.deleteScans).toHaveBeenCalledTimes(1);
    finish(writeSuccess("scan-a"));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it("shows Thai deletion labels and hides write controls for viewers", async () => {
    const user = userEvent.setup();
    const view = renderWithIntl(<JobScanRecordsScreen />, {
      locale: "th",
      workspace: false,
    });
    // The active "needs location" filter states each row's status once.
    expect(
      within(screen.getByRole("list")).queryAllByText("รอระบุตำแหน่ง"),
    ).toHaveLength(0);
    expect(
      within(screen.getByRole("list")).queryByText("ระบุตำแหน่งแล้ว"),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "ตัวเลือกรายการ FO001" }),
    );
    expect(
      screen.getByRole("menuitem", { name: "ลบรายการ FO001" }),
    ).toBeVisible();
    view.unmount();
    mocks.canManage = false;
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "th",
      workspace: false,
    });
    expect(
      screen.queryByRole("button", { name: /ตัวเลือกรายการ/ }),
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
      screen.getByRole("textbox", {
        name: /Search scanned records/,
        hidden: true,
      }),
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
      screen.getByRole("textbox", {
        name: /Search scanned records/,
        hidden: true,
      }),
      "zzz",
    );
    expect(
      await screen.findByText("No records match “zzz”."),
    ).toBeInTheDocument();
    await user.click(screen.getByText("Clear search", { selector: "button" }));
    expect(await screen.findByText("FO001")).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: /Search scanned records/ }),
    ).toHaveValue("");
  });

  it("restores status and search from the URL after Back or refresh", async () => {
    const user = userEvent.setup();
    const view = renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(screen.getByRole("button", { name: "All" }));
    await user.type(
      screen.getByRole("textbox", {
        name: /Search scanned records/,
        hidden: true,
      }),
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
    expect(
      screen.getByRole("textbox", { name: /Search scanned records/ }),
    ).toHaveValue("FO00");
    await waitFor(() =>
      expect(mocks.listCalls.at(-1)).toMatchObject({
        filter: "ALL",
        search: "FO00",
      }),
    );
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
      screen.queryByRole("menuitem", { name: "Delete record FO001" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Actions for record FO001" }),
    ).toBeDisabled();
    await user.click(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(
      screen.queryByRole("button", { name: /selected record/ }),
    ).toBeNull();
    expect(mocks.deleteScans).not.toHaveBeenCalled();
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
      screen.getByRole("button", { name: "Delete 1 selected record" }),
    );
    const dialog = screen.getByRole("dialog");
    // A live update makes this page continue scanning behind the dialog.
    phase = "updating";
    view.rerender(<JobScanRecordsScreen />);
    await waitFor(() =>
      expect(mocks.listCalls.at(-1)).toMatchObject({ scanCursor: "scan-next" }),
    );
    const confirm = within(dialog).getByRole("button", { name: "Delete" });
    expect(confirm).toBeDisabled();
    expect(dialog).toHaveTextContent(
      "Actions are available once this page is up to date.",
    );
    await user.click(confirm);
    expect(mocks.deleteScans).not.toHaveBeenCalled();
    // Cancelling is still possible.
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("dismisses deletion when a live result removes its target from the page", async () => {
    const user = userEvent.setup();
    const view = render();
    await user.click(
      screen.getByRole("button", { name: "Actions for record FO001" }),
    );
    await user.click(
      screen.getByRole("menuitem", { name: "Delete record FO001" }),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    // The record now fails this page's filter; another fresh result arrives.
    mocks.records = originalRecords.filter((record) => record.id !== "scan-a");
    view.rerender(<JobScanRecordsScreen />);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("FO001")).toBeNull();
    expect(screen.getByText("FO003")).toBeInTheDocument();
    expect(mocks.deleteScans).not.toHaveBeenCalled();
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
  const user = userEvent.setup();
  renderWithIntl(<JobScanRecordsScreen />, { locale: "en", workspace: false });
  await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
  await user.click(
    screen.getByRole("button", { name: "Set location for 1 record" }),
  );
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      screen.queryByRole("region", { name: "Choose a location" }),
    ).toBeNull(),
  );
  expect(screen.getByRole("checkbox", { name: "Select FO001" })).toBeChecked();
});
it("explicit location Cancel consumes its step before the next Back", async () => {
  const user = userEvent.setup();
  renderWithIntl(<JobScanRecordsScreen />, { locale: "en", workspace: false });
  await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
  await user.click(
    screen.getByRole("button", { name: "Set location for 1 record" }),
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(
      new URLSearchParams(window.location.search).has("jobRecordsLocation"),
    ).toBe(false),
  );
  expect(
    screen.queryByRole("region", { name: "Choose a location" }),
  ).toBeNull();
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
  await user.click(screen.getByRole("button", { name: /ZONE-A/ }));
  expect(mocks.assign).not.toHaveBeenCalled();
  expect(
    screen.getByRole("dialog", {
      name: "Review location change for 2 tickets",
    }),
  ).toHaveTextContent("Dock → ZONE-A");
  mocks.records = mocks.records.map((record) =>
    record.id === "scan-a" ? { ...record, version: 2 } : record,
  );
  view.rerender(<JobScanRecordsScreen />);
  expect(
    screen.getByRole("button", { name: "Change 2 tickets" }),
  ).toBeDisabled();
  expect(mocks.assign).not.toHaveBeenCalled();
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
      expect(
        screen.queryByRole("region", { name: "Choose a location" }),
      ).toBeNull(),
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
  mocks.deleteScans.mockImplementationOnce(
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
      screen.getByRole("button", { name: "Delete 1 selected record" }),
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() => expect(mocks.deleteScans).toHaveBeenCalledOnce());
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
    expect(
      screen.queryByRole("region", { name: "Choose a location" }),
    ).toBeNull(),
  );
  await waitFor(() =>
    expect(
      new URLSearchParams(window.location.search).has("jobRecordsLocation"),
    ).toBe(false),
  );
});

it("a delayed picker focus must not steal a user's newly focused search field", async () => {
  window.history.replaceState(
    null,
    "",
    "/en/finished-goods/scan/records?source=keep",
  );
  const frames = new Map<number, FrameRequestCallback>();
  let sequence = 0;
  const request = vi
    .spyOn(window, "requestAnimationFrame")
    .mockImplementation((callback) => {
      const id = ++sequence;
      frames.set(id, callback);
      return id;
    });
  const cancel = vi
    .spyOn(window, "cancelAnimationFrame")
    .mockImplementation((id) => {
      frames.delete(id);
    });
  try {
    const user = userEvent.setup();
    renderWithIntl(<JobScanRecordsScreen />, {
      locale: "en",
      workspace: false,
    });
    await user.click(screen.getByRole("checkbox", { name: "Select FO001" }));
    await user.click(
      screen.getByRole("button", { name: "Set location for 1 record" }),
    );
    const search = screen.getByRole("textbox", {
      name: /Search scanned records/,
      hidden: true,
    });
    act(() => search.focus());
    act(() => {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(performance.now());
    });
    expect(search).toHaveFocus();
    await user.type(search, "FO00", { skipClick: true });
    expect(search).toHaveValue("FO00");
    await waitFor(() =>
      expect(
        new URLSearchParams(window.location.search).has("jobRecordsLocation"),
      ).toBe(false),
    );
    expect(new URLSearchParams(window.location.search).get("source")).toBe(
      "keep",
    );
    expect(
      screen.queryByRole("region", { name: "Choose a location" }),
    ).not.toBeInTheDocument();
  } finally {
    request.mockRestore();
    cancel.mockRestore();
  }
});
