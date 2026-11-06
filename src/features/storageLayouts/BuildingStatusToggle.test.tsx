import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  allowed: true,
  status: "DRAFT",
  blocked: false,
  ready: true,
  version: 7,
  complete: true,
  capacityExceeded: false,
  canArchive: true,
  mutation: vi.fn(),
  query: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQuery: (...args: unknown[]) => {
    state.query(...args);
    if (args[1] === "skip") return undefined;
    // One shape answers the status, lifecycle-impact and readiness reads.
    return {
      ok: true,
      value: {
        found: true,
        status: state.status,
        version: state.version,
        blocked: state.blocked,
        ready: state.ready,
        zoneCount: 3,
        positionCount: 4,
        namedRegistrationCount: 1,
        issues: [],
        complete: state.complete,
        capacityExceeded: state.capacityExceeded,
        canArchive: state.canArchive,
      },
    };
  },
  useMutation: () => state.mutation,
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    permissionsReady: true,
    navigationPermissions: state.allowed
      ? ["masterData.storageLayout.activate"]
      : [],
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: "a",
  useRouter: () => ({ push: vi.fn() }),
}));
import { BuildingStatusToggle } from "./BuildingStatusToggle";

/** The switch opens a whole-building confirmation; confirm runs the write. */
function toggle(confirm = "Activate building") {
  fireEvent.click(screen.getByRole("switch"));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: confirm }),
  );
}

function renderToggle() {
  return renderWithIntl(
    <BuildingStatusToggle
      warehouseId="warehouse"
      buildingId="building"
      code="MAIN"
      status="DRAFT"
    />,
    { locale: "en", workspace: false },
  );
}
beforeEach(() => {
  state.query.mockReset();
  state.allowed = true;
  state.status = "DRAFT";
  state.blocked = false;
  state.ready = true;
  state.version = 7;
  state.complete = true;
  state.capacityExceeded = false;
  state.canArchive = true;
  state.mutation
    .mockReset()
    .mockResolvedValue({ ok: true, value: { written: true } });
});
describe("building status control", () => {
  it("submits the saved version and waits for the authoritative status", async () => {
    renderToggle();
    fireEvent.click(
      screen.getByRole("switch", { name: "Building status: MAIN" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Activate MAIN?" });
    expect(within(dialog).getByTestId("status-impact")).toHaveTextContent(
      "3 storage spots · 4 exact positions · 1 registered location",
    );
    expect(state.mutation).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Activate building" }),
    );
    await waitFor(() =>
      expect(state.mutation).toHaveBeenCalledWith(
        expect.objectContaining({
          buildingId: "building",
          warehouseId: "warehouse",
          expectedVersion: 7,
        }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("switch")).toHaveAttribute(
        "aria-checked",
        "false",
      ),
    );
  });
  it("explains the stock guard and prevents deactivation", () => {
    state.status = "ACTIVE";
    state.blocked = true;
    renderToggle();
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(
      screen.queryByText(/Move or release all stock/),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Why status cannot change: MAIN" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      /Move or release all stock/,
    );
    fireEvent.click(screen.getByRole("switch"));
    expect(state.mutation).not.toHaveBeenCalled();
  });
  it("withholds activation until the server preflight passes and links to review", () => {
    state.ready = false;
    renderToggle();
    fireEvent.click(screen.getByRole("switch"));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(/server check found issues/);
    expect(
      within(dialog).getByRole("button", { name: "Activate building" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("link", { name: "Review and activate" }),
    ).toHaveAttribute("href", "/master-data/storage-layouts/building/review");
    expect(state.mutation).not.toHaveBeenCalled();
  });
  it("confirms a whole-building return to Draft with the affected count", async () => {
    state.status = "ACTIVE";
    renderToggle();
    fireEvent.click(screen.getByRole("switch"));
    const dialog = screen.getByRole("dialog", {
      name: "Return MAIN to Draft?",
    });
    expect(dialog).toHaveTextContent(/applies to the whole building/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(state.mutation).not.toHaveBeenCalled();
    toggle("Return building to Draft");
    await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  });
  it("keeps status read-only without activation permission", () => {
    state.allowed = false;
    renderToggle();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getByText(/Draft/)).toBeVisible();
  });
  it("offers setup review when activation validation fails", async () => {
    state.mutation.mockResolvedValue({
      ok: true,
      value: { written: false, error: { code: "STORAGE_STACK_REQUIRED" } },
    });
    renderToggle();
    toggle();
    expect(
      await screen.findByRole("link", { name: "Review building setup · MAIN" }),
    ).toHaveAttribute("href", "/master-data/storage-layouts/building/review");
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  });
  it("handles transport errors without changing the displayed state", async () => {
    state.mutation.mockRejectedValue(new Error("offline"));
    renderToggle();
    toggle();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Check your connection/,
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("switch")).not.toBeDisabled();
  });
  it("does not route an access denial to building setup", async () => {
    state.mutation.mockResolvedValue({
      ok: false,
      denial: { code: "PERMISSION_MISSING" },
    });
    renderToggle();
    toggle();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /workspace administrator/,
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
  it.each(["version", "building", "warehouse"])(
    "clears obsolete errors when %s changes",
    async (changed) => {
      state.mutation.mockRejectedValue(new Error("offline"));
      const view = renderToggle();
      toggle();
      await screen.findByRole("alert");
      if (changed === "version") state.version = 8;
      view.rerender(
        <NextIntlClientProvider
          locale="en"
          messages={messagesFor("en")}
          timeZone="Asia/Bangkok"
        >
          <EnvironmentProvider environment={unconfiguredEnvironment}>
            <BuildingStatusToggle
              warehouseId={
                changed === "warehouse" ? "another-warehouse" : "warehouse"
              }
              buildingId={
                changed === "building" ? "another-building" : "building"
              }
              code="MAIN"
              status="DRAFT"
            />
          </EnvironmentProvider>
        </NextIntlClientProvider>,
      );
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );
  it("prevents repeat writes while saving", async () => {
    let finish!: (value: unknown) => void;
    state.mutation.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderToggle();
    toggle();
    const confirm = within(screen.getByRole("dialog")).getByRole("button", {
      name: /Saving status/,
    });
    expect(confirm).toBeDisabled();
    expect(screen.getByRole("switch", { hidden: true })).toBeDisabled();
    fireEvent.click(confirm);
    expect(state.mutation).toHaveBeenCalledTimes(1);
    finish({ ok: true, value: { written: true } });
    await waitFor(() => expect(screen.getByRole("switch")).not.toBeDisabled());
  });
});
import { EnvironmentProvider } from "@/components/providers/EnvironmentProvider";
import { unconfiguredEnvironment } from "@tests/fixtures/intl-render";
import { NextIntlClientProvider } from "next-intl";
import { messagesFor } from "@/i18n/messages";

it("uses shared occupancy controls without a second status subscription", () => {
  renderWithIntl(
    <BuildingStatusToggle
      warehouseId="warehouse"
      buildingId="building"
      code="MAIN"
      status="DRAFT"
      sharedControl={{
        loaded: true,
        value: { status: "ACTIVE", version: 9, blocked: true },
      }}
    />,
    { locale: "en", workspace: false },
  );
  expect(state.query).toHaveBeenCalledWith(expect.anything(), "skip");
  expect(screen.getByRole("switch")).toBeDisabled();
  expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  expect(screen.queryByText("Checking status…")).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Why status cannot change: MAIN" }),
  );
  expect(
    screen.getByText(
      "Move or release all stock and reservations before returning to Draft.",
    ),
  ).toBeVisible();
});

it("replaces shared occupancy loading with a usable authoritative status", () => {
  const renderState = (loaded: boolean) => (
    <BuildingStatusToggle
      warehouseId="warehouse"
      buildingId="building"
      code="MAIN"
      status="DRAFT"
      sharedControl={{
        loaded,
        value: loaded
          ? { status: "ACTIVE", version: 9, blocked: false }
          : undefined,
      }}
    />
  );
  const { rerender } = renderWithIntl(renderState(false), {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  expect(screen.getByText("Checking status…")).toBeInTheDocument();
  expect(screen.getByRole("switch")).toBeDisabled();
  rerender(renderState(true));
  expect(screen.queryByText("Checking status…")).not.toBeInTheDocument();
  expect(screen.getByRole("switch")).toBeEnabled();
  expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
});

it("reports unavailable shared controls after loading instead of spinning indefinitely", () => {
  renderWithIntl(
    <BuildingStatusToggle
      warehouseId="warehouse"
      buildingId="building"
      code="MAIN"
      status="DRAFT"
      sharedControl={{ loaded: true, value: null }}
    />,
    { locale: "en", workspace: false },
  );
  expect(screen.queryByText("Checking status…")).not.toBeInTheDocument();
  expect(screen.getByRole("switch")).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Why status cannot change: MAIN" }),
  );
  expect(
    screen.getByText("Status unavailable. Refresh to try again."),
  ).toBeVisible();
});

it.each(["DRAFT", "ACTIVE"])(
  "shows the capacity reason and minimum counts before blocking %s lifecycle confirmation",
  (status) => {
    state.status = status;
    state.complete = false;
    state.capacityExceeded = true;
    state.canArchive = false;
    renderToggle();
    fireEvent.click(screen.getByRole("switch"));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      "This building has more storage areas and positions than can be checked safely at once.",
    );
    expect(within(dialog).getByTestId("status-impact")).toHaveTextContent(
      "Minimum counts; some addresses are not included.",
    );
    const confirm = within(dialog).getByRole("button", {
      name:
        status === "ACTIVE" ? "Return building to Draft" : "Activate building",
    });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(state.mutation).not.toHaveBeenCalled();
  },
);

it("uses the capacity recovery text for an actual server refusal", async () => {
  state.mutation.mockResolvedValue({
    ok: true,
    value: { written: false, error: { code: "LAYOUT_CAPACITY_LIMIT" } },
  });
  renderToggle();
  toggle();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Keep the current layout and contact an administrator",
  );
});

it("honors the server archive capability even without a capacity flag", () => {
  state.status = "ACTIVE";
  state.canArchive = false;
  renderToggle();
  fireEvent.click(screen.getByRole("switch"));
  expect(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Return building to Draft",
    }),
  ).toBeDisabled();
  expect(state.mutation).not.toHaveBeenCalled();
});

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { guardedNavigate } from "@/lib/navigationGuard";
import { trackAppHistory } from "@/lib/browser/appHistory";

it.each(["DRAFT", "ACTIVE"])(
  "protects pending %s lifecycle writes and consumes completion before the next Back",
  async (status) => {
    state.status = status;
    window.history.replaceState(
      null,
      "",
      "/en/finished-goods?origin=1#records",
    );
    const releaseHistory = trackAppHistory();
    window.history.pushState(
      null,
      "",
      "/en/master-data/storage-layouts?view=all#buildings",
    );
    let finish!: (value: unknown) => void;
    state.mutation.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderWithIntl(
      <NavigationGuardProvider>
        <BuildingStatusToggle
          warehouseId="warehouse"
          buildingId="building"
          code="MAIN"
          status="DRAFT"
        />
      </NavigationGuardProvider>,
      { locale: "en", workspace: false },
    );
    toggle(
      status === "ACTIVE" ? "Return building to Draft" : "Activate building",
    );
    await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
    const leave = vi.fn();
    act(() => guardedNavigate(leave));
    expect(leave).not.toHaveBeenCalled();
    expect(screen.getByTestId("navigation-guard-pending")).toBeVisible();
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await act(async () => {
      finish({ ok: true, value: { written: true } });
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(leave).not.toHaveBeenCalled();
    act(() => guardedNavigate(leave));
    await waitFor(() => expect(leave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.location.href).not.toMatch(/overlay/));
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/en/finished-goods?origin=1#records"),
    );
    releaseHistory();
  },
);
