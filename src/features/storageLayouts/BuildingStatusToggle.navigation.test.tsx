import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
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
import { storageLayoutRefs } from "@/lib/convex/storageLayoutApi";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { BuildingStatusToggle } from "./BuildingStatusToggle";

const state = vi.hoisted(() => ({
  allowed: true,
  status: "DRAFT" as "DRAFT" | "ARCHIVED",
  ready: true,
  push: vi.fn(),
  writes: [] as Record<string, unknown>[],
  settle: undefined as undefined | ((value: unknown) => void),
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => {
    if (args === "skip") return undefined;
    if (ref === storageLayoutRefs.statusControl)
      return {
        ok: true,
        value: { status: state.status, version: 7, blocked: false },
      };
    if (ref === storageLayoutRefs.readiness)
      return {
        ok: true,
        value: { found: true, ready: state.ready, version: 7, issues: [] },
      };
    if (ref === storageLayoutRefs.lifecycleImpact)
      return {
        ok: true,
        value: {
          found: true,
          complete: true,
          zoneCount: 1,
          positionCount: 1,
          namedRegistrationCount: 0,
          capacityExceeded: false,
          canArchive: true,
        },
      };
    throw new Error("Unexpected query");
  },
  useMutation: getTestMutation,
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
  useRouter: () => ({ push: state.push }),
}));

const ORIGIN = "/th/finished-goods?origin=1#records";
const CATALOGUE = "/th/master-data/storage-layouts?view=all#buildings";
const here = () =>
  window.location.pathname + window.location.search + window.location.hash;
let releaseHistory: () => void = () => {};

beforeEach(() => {
  state.allowed = true;
  state.status = "DRAFT";
  state.ready = true;
  state.push.mockReset();
  state.writes = [];
  state.settle = undefined;
  registerTestMutation(
    storageLayoutRefs.activate,
    (args: Record<string, unknown>) => {
      state.writes.push(args);
      return new Promise((resolve) => {
        state.settle = resolve;
      });
    },
  );
  window.history.replaceState(null, "", ORIGIN);
  releaseHistory = trackAppHistory();
  window.history.pushState(null, "", CATALOGUE);
});
afterEach(() => {
  releaseHistory();
  cleanup();
});

function Row() {
  return (
    <article aria-labelledby="row-heading">
      <h2 id="row-heading">Main storage</h2>
      <BuildingStatusToggle
        warehouseId="warehouse"
        buildingId="building"
        code="MAIN"
        status="DRAFT"
      />
    </article>
  );
}
const render = () =>
  renderWithIntl(<Row />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
const trigger = () =>
  screen.getByRole("button", { name: "Building actions: MAIN", hidden: true });
function openMenu() {
  fireEvent.pointerDown(trigger(), { button: 0, ctrlKey: false });
  return screen.getByRole("menu");
}

it("native Back dismisses the building actions menu before the next Back restores the actual origin", async () => {
  render();
  openMenu();
  await waitFor(() => expect(window.location.search).toMatch(/overlay/));
  act(() => window.history.back());
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(here()).toBe(CATALOGUE);
  act(() => window.history.back());
  await waitFor(() => expect(here()).toBe(ORIGIN));
  expect(state.writes).toHaveLength(0);
});

it("Forward reopens the building actions menu after native Back", async () => {
  render();
  openMenu();
  await waitFor(() => expect(window.location.search).toMatch(/overlay/));
  act(() => window.history.back());
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  act(() => window.history.forward());
  await waitFor(() => expect(screen.getByRole("menu")).toBeVisible());
});

it("choosing Activate consumes the menu entry, Cancel returns focus to the trigger, and the next Back restores the actual origin", async () => {
  render();
  const menu = openMenu();
  fireEvent.click(
    within(menu).getByRole("menuitem", { name: "Activate building" }),
  );
  const dialog = await screen.findByRole("dialog", { name: "Activate MAIN?" });
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(trigger()).toHaveFocus());
  await waitFor(() => expect(here()).toBe(CATALOGUE));
  act(() => window.history.back());
  await waitFor(() => expect(here()).toBe(ORIGIN));
  expect(state.writes).toHaveLength(0);
});

it.each(["accepted", "rejected"] as const)(
  "an %s activation returns focus to the re-enabled trigger and the next Back restores the actual origin",
  async (outcome) => {
    render();
    openMenu();
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Activate building" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Activate MAIN?",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Activate building" }),
    );
    await waitFor(() => expect(state.writes).toHaveLength(1));
    expect(trigger()).toHaveAttribute("aria-disabled", "true");
    await act(async () => {
      state.settle?.(
        outcome === "accepted"
          ? { ok: true, value: { written: true } }
          : {
              ok: true,
              value: { written: false, error: { code: "VERSION_CONFLICT" } },
            },
      );
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(trigger()).toHaveFocus());
    expect(trigger()).not.toHaveAttribute("aria-disabled");
    await waitFor(() => expect(here()).toBe(CATALOGUE));
    act(() => window.history.back());
    await waitFor(() => expect(here()).toBe(ORIGIN));
    expect(state.writes).toHaveLength(1);
  },
);

it("moves focus to the row heading when the trigger is gone as the confirmation closes", async () => {
  const view = render();
  openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: "Activate building" }));
  await screen.findByRole("dialog", { name: "Activate MAIN?" });
  // Activation permission is withdrawn: the row keeps only its read-only badge.
  state.allowed = false;
  view.rerender(<Row />);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByRole("button", { name: /Building actions/ })).toBeNull();
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "Main storage" })).toHaveFocus(),
  );
});

it("the Review link consumes the menu entry before routing to review", async () => {
  render();
  const menu = openMenu();
  await waitFor(() => expect(window.location.search).toMatch(/overlay/));
  const review = within(menu).getByRole("menuitem", {
    name: "Review and activate",
  });
  expect(review).toHaveAttribute(
    "href",
    "/master-data/storage-layouts/building/review",
  );
  fireEvent.click(review);
  await waitFor(() =>
    expect(state.push).toHaveBeenCalledExactlyOnceWith(
      "/master-data/storage-layouts/building/review",
    ),
  );
  // The push happens from the consumed catalogue entry, not over the menu's.
  expect(here()).toBe(CATALOGUE);
  expect(screen.queryByRole("menu")).toBeNull();
});

it("withdrawing activation while the menu is open consumes its entry, focuses the row heading, and a regrant does not reopen it", async () => {
  const view = render();
  openMenu();
  await waitFor(() => expect(window.location.search).toMatch(/overlay/));
  state.allowed = false;
  view.rerender(<Row />);
  await waitFor(() => expect(here()).toBe(CATALOGUE));
  expect(screen.queryByRole("menu")).toBeNull();
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "Main storage" })).toHaveFocus(),
  );
  state.allowed = true;
  view.rerender(<Row />);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(trigger()).toBeVisible();
  // Forward to the revoked menu entry must not reopen it after the regrant.
  act(() => window.history.forward());
  await new Promise((resolve) => setTimeout(resolve, 50));
  await waitFor(() => expect(here()).toBe(CATALOGUE));
  expect(screen.queryByRole("menu")).toBeNull();
  act(() => window.history.back());
  await waitFor(() => expect(here()).toBe(ORIGIN));
});

it("a building archived elsewhere closes the open confirmation through its own entry and does not return", async () => {
  const view = render();
  openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: "Activate building" }));
  await screen.findByRole("dialog", { name: "Activate MAIN?" });
  await waitFor(() => expect(window.location.search).toMatch(/overlay/));
  state.status = "ARCHIVED";
  view.rerender(<Row />);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(here()).toBe(CATALOGUE));
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "Main storage" })).toHaveFocus(),
  );
  state.status = "DRAFT";
  view.rerender(<Row />);
  expect(screen.queryByRole("dialog")).toBeNull();
  // Forward to the retired confirmation entry must not reopen it.
  act(() => window.history.forward());
  await new Promise((resolve) => setTimeout(resolve, 50));
  await waitFor(() => expect(here()).toBe(CATALOGUE));
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => window.history.back());
  await waitFor(() => expect(here()).toBe(ORIGIN));
  expect(state.writes).toHaveLength(0);
});

it("a pending write keeps its confirmation when activation is withdrawn, until the server answers", async () => {
  const view = render();
  openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: "Activate building" }));
  const dialog = await screen.findByRole("dialog", { name: "Activate MAIN?" });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Activate building" }),
  );
  await waitFor(() => expect(state.writes).toHaveLength(1));
  state.allowed = false;
  view.rerender(<Row />);
  expect(screen.getByRole("dialog", { name: "Activate MAIN?" })).toBeVisible();
  // Native Back cannot dismiss a confirmation whose write is in flight.
  act(() => window.history.back());
  expect(screen.getByRole("dialog", { name: "Activate MAIN?" })).toBeVisible();
  await act(async () => {
    state.settle?.({ ok: true, value: { written: true } });
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(here()).toBe(CATALOGUE));
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "Main storage" })).toHaveFocus(),
  );
  expect(state.writes).toHaveLength(1);
});

it("keyboard Confirm keeps focus inside the confirmation while pending without a second write", async () => {
  render();
  openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: "Activate building" }));
  const dialog = await screen.findByRole("dialog", { name: "Activate MAIN?" });
  const confirm = within(dialog).getByRole("button", {
    name: "Activate building",
  });
  confirm.focus();
  fireEvent.click(confirm);
  await waitFor(() => expect(state.writes).toHaveLength(1));
  const pending = within(dialog).getByRole("button", { name: /Saving status/ });
  expect(pending).toHaveFocus();
  expect(pending).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(pending);
  fireEvent.keyDown(pending, { key: "Enter" });
  expect(state.writes).toHaveLength(1);
  await act(async () => {
    state.settle?.({ ok: true, value: { written: true } });
  });
  await waitFor(() => expect(trigger()).toHaveFocus());
});

it("the not-ready confirmation's Review link consumes the confirmation entry before routing", async () => {
  state.ready = false;
  render();
  openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: "Activate building" }));
  const dialog = await screen.findByRole("dialog", { name: "Activate MAIN?" });
  await waitFor(() => expect(window.location.search).toMatch(/overlay/));
  fireEvent.click(
    within(dialog).getByRole("link", { name: "Review and activate" }),
  );
  await waitFor(() =>
    expect(state.push).toHaveBeenCalledExactlyOnceWith(
      "/master-data/storage-layouts/building/review",
    ),
  );
  expect(here()).toBe(CATALOGUE);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("a menu closed by Back before activation is withdrawn cannot revive on Forward after a regrant", async () => {
  const view = render();
  openMenu();
  await waitFor(() => expect(window.location.search).toMatch(/overlay/));
  // Close with native Back: the menu entry now waits in Forward history.
  act(() => window.history.back());
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(here()).toBe(CATALOGUE);
  state.allowed = false;
  view.rerender(<Row />);
  state.allowed = true;
  view.rerender(<Row />);
  expect(trigger()).toBeVisible();
  act(() => window.history.forward());
  await new Promise((resolve) => setTimeout(resolve, 50));
  await waitFor(() => expect(here()).toBe(CATALOGUE));
  expect(screen.queryByRole("menu")).toBeNull();
  act(() => window.history.back());
  await waitFor(() => expect(here()).toBe(ORIGIN));
});

it("a confirmation cancelled before the building is archived cannot revive on Forward after it returns", async () => {
  const view = render();
  openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: "Activate building" }));
  const dialog = await screen.findByRole("dialog", { name: "Activate MAIN?" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(here()).toBe(CATALOGUE));
  state.status = "ARCHIVED";
  view.rerender(<Row />);
  state.status = "DRAFT";
  view.rerender(<Row />);
  act(() => window.history.forward());
  await new Promise((resolve) => setTimeout(resolve, 50));
  await waitFor(() => expect(here()).toBe(CATALOGUE));
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => window.history.back());
  await waitFor(() => expect(here()).toBe(ORIGIN));
  expect(state.writes).toHaveLength(0);
});
