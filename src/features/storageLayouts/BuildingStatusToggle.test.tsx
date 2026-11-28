import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { storageLayoutRefs } from "@/lib/convex/storageLayoutApi";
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

function openActionsMenu(code = "MAIN") {
  const trigger = screen.getByRole("button", {
    name: `Building actions: ${code}`,
  });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  return trigger;
}

/** A menu action consumes the menu's Back entry, then opens its confirmation. */
async function chooseMenuAction(options: { name: string }) {
  fireEvent.click(screen.getByRole("menuitem", options));
  return await screen.findByRole("dialog");
}

/** The overflow action opens a whole-building confirmation; confirm runs the write. */
async function toggle(confirm = "Activate building") {
  openActionsMenu();
  const dialog = await chooseMenuAction({ name: confirm });
  fireEvent.click(within(dialog).getByRole("button", { name: confirm }));
}

type SharedControl = ComponentProps<
  typeof BuildingStatusToggle
>["sharedControl"];

function renderToggle(sharedControl?: SharedControl) {
  return renderWithIntl(
    <BuildingStatusToggle
      warehouseId="warehouse"
      buildingId="building"
      code="MAIN"
      status="DRAFT"
      {...(sharedControl === undefined ? {} : { sharedControl })}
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
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeVisible();
    openActionsMenu("MAIN");
    expect(
      screen.getByRole("menuitem", { name: "Review and activate" }),
    ).toHaveAttribute("href", "/master-data/storage-layouts/building/review");
    await chooseMenuAction({ name: "Activate building" });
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
    await waitFor(() => expect(screen.getByText("Draft")).toBeVisible());
  });
  it("explains the stock guard and prevents deactivation", async () => {
    state.status = "ACTIVE";
    state.blocked = true;
    renderToggle();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Move or release all stock/),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Why status cannot change: MAIN" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      /Move or release all stock/,
    );
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    openActionsMenu("MAIN");
    const deactivate = screen.getByRole("menuitem", {
      name: "Return building to Draft",
    });
    expect(deactivate).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(deactivate);
    expect(state.mutation).not.toHaveBeenCalled();
  });
  it("withholds activation until the server preflight passes and links to review", async () => {
    state.ready = false;
    renderToggle();
    openActionsMenu("MAIN");
    await chooseMenuAction({ name: "Activate building" });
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
    openActionsMenu("MAIN");
    await chooseMenuAction({ name: "Return building to Draft" });
    const dialog = screen.getByRole("dialog", {
      name: "Return MAIN to Draft?",
    });
    expect(dialog).toHaveTextContent(/applies to the whole building/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(state.mutation).not.toHaveBeenCalled();
    await toggle("Return building to Draft");
    await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  });
  it("keeps status read-only without activation permission", async () => {
    state.allowed = false;
    renderToggle();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Building actions: MAIN" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Draft/)).toBeVisible();
  });
  it("offers setup review when activation validation fails", async () => {
    state.mutation.mockResolvedValue({
      ok: true,
      value: { written: false, error: { code: "STORAGE_STACK_REQUIRED" } },
    });
    renderToggle();
    await toggle();
    expect(
      await screen.findByRole("link", { name: "Review building setup · MAIN" }),
    ).toHaveAttribute("href", "/master-data/storage-layouts/building/review");
    expect(screen.getByText("Draft")).toBeVisible();
  });
  it("handles transport errors without changing the displayed state", async () => {
    state.mutation.mockRejectedValue(new Error("offline"));
    renderToggle();
    await toggle();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Check your connection/,
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Building actions: MAIN" }),
    ).not.toBeDisabled();
  });
  it("does not route an access denial to building setup", async () => {
    state.mutation.mockResolvedValue({
      ok: false,
      denial: { code: "PERMISSION_MISSING" },
    });
    renderToggle();
    await toggle();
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
      await toggle();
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
    await toggle();
    const confirm = within(screen.getByRole("dialog")).getByRole("button", {
      name: /Saving status/,
    });
    // Inert but focusable, so keyboard focus stays inside the dialog.
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    // Focusable for focus return, but announced and inert while saving.
    expect(
      screen.getByRole("button", {
        name: "Building actions: MAIN",
        hidden: true,
      }),
    ).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(confirm);
    expect(state.mutation).toHaveBeenCalledTimes(1);
    finish({ ok: true, value: { written: true } });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Building actions: MAIN" }),
      ).not.toHaveAttribute("aria-disabled"),
    );
  });
});
import { EnvironmentProvider } from "@/components/providers/EnvironmentProvider";
import { unconfiguredEnvironment } from "@tests/fixtures/intl-render";
import { NextIntlClientProvider } from "next-intl";
import { messagesFor } from "@/i18n/messages";

describe("catalogue status control", () => {
  it("announces and explains a transport failure using the loaded row", async () => {
    state.mutation.mockRejectedValue(new Error("offline"));
    renderToggle({
      loaded: true,
      value: { status: "DRAFT", version: 7, blocked: false },
    });
    await toggle();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Check your connection/,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Status change failed: MAIN" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      /Check your connection/,
    );
    expect(
      screen.getByRole("button", {
        name: "Building actions: MAIN",
        hidden: true,
      }),
    ).toBeEnabled();
    expect(screen.getByText("Draft")).toBeVisible();
  });

  it("shows loading while occupancy is pending and explains a refused occupancy read", async () => {
    function Fixture() {
      const [loaded, setLoaded] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setLoaded(true)}>
            Refuse occupancy
          </button>
          <BuildingStatusToggle
            warehouseId="warehouse"
            buildingId="building"
            code="MAIN"
            status="DRAFT"
            sharedControl={{ loaded, value: null }}
          />
        </>
      );
    }

    renderWithIntl(<Fixture />, { locale: "en", workspace: false });
    expect(screen.getByRole("status")).toHaveTextContent("Checking status");
    openActionsMenu("MAIN");
    expect(
      screen.getByRole("menuitem", { name: "Activate building" }),
    ).toHaveAttribute("aria-disabled", "true");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Refuse occupancy" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    openActionsMenu("MAIN");
    expect(
      screen.getByRole("menuitem", { name: "Activate building" }),
    ).toHaveAttribute("aria-disabled", "true");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.click(
      screen.getByRole("button", { name: "Why status cannot change: MAIN" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("Status unavailable.");
  });

  it("shows the reason when the server refuses the write", async () => {
    state.mutation.mockResolvedValue({
      ok: false,
      denial: { code: "PERMISSION_MISSING" },
    });
    renderToggle({
      loaded: true,
      value: { status: "DRAFT", version: 7, blocked: false },
    });
    await toggle();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /workspace administrator/,
    );
    expect(screen.getByText("Draft")).toBeVisible();
  });

  it("retries with the same request ID and waits for authoritative occupancy after a save", async () => {
    let fail!: (error: Error) => void;
    state.mutation.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    function Fixture() {
      const [status, setStatus] = useState<"ACTIVE" | "DRAFT">("DRAFT");
      return (
        <>
          <button type="button" onClick={() => setStatus("ACTIVE")}>
            Publish occupancy
          </button>
          <BuildingStatusToggle
            warehouseId="warehouse"
            buildingId="building"
            code="MAIN"
            status="DRAFT"
            sharedControl={{
              loaded: true,
              value: {
                status,
                version: status === "DRAFT" ? 7 : 8,
                blocked: false,
              },
            }}
          />
        </>
      );
    }
    renderWithIntl(<Fixture />, { locale: "en", workspace: false });
    await toggle();
    const confirm = within(screen.getByRole("dialog")).getByRole("button", {
      name: /Saving status/,
    });
    // Inert but focusable, so keyboard focus stays inside the dialog.
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    // Focusable for focus return, but announced and inert while saving.
    expect(
      screen.getByRole("button", {
        name: "Building actions: MAIN",
        hidden: true,
      }),
    ).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(confirm);
    expect(state.mutation).toHaveBeenCalledTimes(1);
    fail(new Error("offline"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Check your connection/,
    );
    await toggle();
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(state.mutation).toHaveBeenCalledTimes(2);
    const firstArgs = state.mutation.mock.calls[0]![0];
    expect(firstArgs.requestId).toEqual(expect.any(String));
    expect(state.mutation).toHaveBeenLastCalledWith(firstArgs);
    expect(screen.getByText("Draft")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish occupancy" }));
    expect(screen.getByText("Active")).toBeVisible();
  });

  it("uses shared occupancy controls without a second status subscription", async () => {
    renderToggle({
      loaded: true,
      value: { status: "ACTIVE", version: 9, blocked: true },
    });
    expect(state.query).toHaveBeenNthCalledWith(
      1,
      storageLayoutRefs.statusControl,
      "skip",
    );
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getByText("Active")).toBeVisible();
    openActionsMenu("MAIN");
    expect(
      screen.getByRole("menuitem", { name: "Return building to Draft" }),
    ).toHaveAttribute("aria-disabled", "true");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.click(
      screen.getByRole("button", { name: "Why status cannot change: MAIN" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      /Move or release all stock/,
    );
    expect(state.mutation).not.toHaveBeenCalled();
  });
});

it.each(["DRAFT", "ACTIVE"])(
  "shows the capacity reason and minimum counts before blocking %s lifecycle confirmation",
  async (status) => {
    state.status = status;
    state.complete = false;
    state.capacityExceeded = true;
    state.canArchive = false;
    renderToggle();
    openActionsMenu("MAIN");
    await chooseMenuAction({
      name:
        status === "ACTIVE" ? "Return building to Draft" : "Activate building",
    });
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
  await toggle();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Keep the current layout and contact an administrator",
  );
});

it("honors the server archive capability even without a capacity flag", async () => {
  state.status = "ACTIVE";
  state.canArchive = false;
  renderToggle();
  openActionsMenu("MAIN");
  await chooseMenuAction({ name: "Return building to Draft" });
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
    await toggle(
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
