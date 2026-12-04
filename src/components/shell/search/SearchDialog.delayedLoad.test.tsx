import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PageSearchContext } from "@/lib/search/resolveIntent";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const harness = vi.hoisted(() => ({
  requested: vi.fn(),
  mode: "resolve" as "resolve" | "reject",
  gate: null as Promise<void> | null,
  release: () => undefined as void,
  settled: Promise.resolve(),
  markSettled: () => undefined as void,
  push: vi.fn(),
  access: {
    status: "READY" as const,
    permissions: ["hr.self.access", "hr.team.review"] as string[],
    today: "2026-10-09",
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    employee: { code: "EMP-DEMO-010", displayName: "Lead" },
    sites: [] as unknown[],
    identityKey: "org-a:user-a",
  },
}));

vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useConvex: () => ({ query: vi.fn() }),
}));
vi.mock("@/lib/ai/client", () => ({ interpretAiSearch: vi.fn() }));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({
    userId: "user-a",
    orgId: "org-a",
    getToken: async () => "token",
  }),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => harness.access,
}));
vi.mock("@/components/providers/AiUsageAccessProvider", () => ({
  useAiUsageAccess: () => ({ status: "NONE", permissions: [] }),
}));
vi.mock("@/components/providers/CustomerNavigationAccessProvider", () => ({
  useCustomerNavigationAccess: () => ({ permissions: [], loading: false }),
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    permissionsReady: false,
    navigationPermissions: [],
    organization: { id: "org-a", name: "Demo Co" },
    denied: false,
    failed: false,
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: harness.push, replace: vi.fn() }),
  usePathname: () => "/hr/review",
}));

function armGate() {
  let resolveGate!: () => void;
  harness.gate = new Promise<void>((resolve) => {
    resolveGate = resolve;
  });
  let resolveSettled!: () => void;
  harness.settled = new Promise<void>((resolve) => {
    resolveSettled = resolve;
  });
  harness.markSettled = resolveSettled;
  harness.release = () => {
    harness.gate = null;
    resolveGate();
  };
}

async function loadFreshSearch() {
  vi.resetModules();
  vi.doMock("./SearchResults", async (importOriginal) => {
    harness.requested();
    try {
      if (harness.gate !== null) await harness.gate;
      if (harness.mode === "reject") {
        throw new Error("Simulated search results chunk failure");
      }
      return await importOriginal();
    } finally {
      harness.markSettled();
    }
  });
  const provider = await import("./GlobalSearchProvider");
  const pageContext = await import("./pageContext");
  return {
    GlobalSearchProvider: provider.GlobalSearchProvider,
    useSearchControls: provider.useSearchControls,
    usePageSearchContext: pageContext.usePageSearchContext,
  };
}

beforeEach(() => {
  harness.requested.mockReset();
  harness.push.mockReset();
  harness.mode = "resolve";
  harness.gate = null;
  harness.release = () => undefined;
  harness.settled = Promise.resolve();
  harness.markSettled = () => undefined;
  harness.access = {
    status: "READY",
    permissions: ["hr.self.access", "hr.team.review"],
    today: "2026-10-09",
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    employee: { code: "EMP-DEMO-010", displayName: "Lead" },
    sites: [],
    identityKey: "org-a:user-a",
  };
});

afterEach(() => {
  harness.release();
});

describe("on-demand global search delayed first-load", () => {
  it("keeps Thai locale shortcut-to-typing immediate, preserves page context and grants, and navigates on selection", async () => {
    armGate();
    const { GlobalSearchProvider, useSearchControls, usePageSearchContext } =
      await loadFreshSearch();

    function Page({ context }: { readonly context: PageSearchContext | null }) {
      usePageSearchContext(context);
      const controls = useSearchControls();
      return (
        <button type="button" onClick={() => controls?.open("AI")}>
          เปิดค้นหา AI
        </button>
      );
    }

    renderWithIntl(
      <GlobalSearchProvider>
        <Page context={{ page: "hr.review", date: "2026-10-08" }} />
      </GlobalSearchProvider>,
      { locale: "th" },
    );

    const dialogModule = await import("./SearchDialog");
    const preload = dialogModule.preloadSearchResults;
    const startedBeforeDialog: boolean[] = [];
    const preloadSpy = vi
      .spyOn(dialogModule, "preloadSearchResults")
      .mockImplementation(() => {
        startedBeforeDialog.push(screen.queryByRole("dialog") === null);
        preload();
      });

    // Nothing requested at startup.
    expect(harness.requested).not.toHaveBeenCalled();

    // Pressing Ctrl+K starts the chunk immediately and focuses the combobox synchronously.
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(startedBeforeDialog).toEqual([true]);
    preloadSpy.mockRestore();
    const input = screen.getByRole("combobox", { name: "ค้นหา" });
    await waitFor(() => expect(input).toHaveFocus());
    await waitFor(() => expect(harness.requested).toHaveBeenCalledOnce());
    expect(
      within(screen.getByRole("dialog")).getByRole("status"),
    ).toHaveTextContent("กำลังโหลดการค้นหา…");

    // First keystrokes are captured while the results chunk is still pending.
    fireEvent.change(input, { target: { value: "วันนี้" } });
    expect(input).toHaveValue("วันนี้");

    // Release the delayed chunk: Thai destination appears, unauthorized admin routes stay hidden.
    act(() => harness.release());
    const todayOption = await screen.findByRole("option", { name: "วันนี้" });
    expect(input).toHaveFocus();
    expect(input).toHaveValue("วันนี้");
    expect(input).toHaveAttribute("aria-activedescendant", todayOption.id);
    expect(screen.queryByRole("option", { name: "พนักงาน" })).toBeNull();

    // Clearing via Escape and switching to AI mode surfaces the formatted Thai page context date.
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "เปิดค้นหา AI" }));
    expect(await screen.findByText(/8 ต\.ค\. 2569/)).toBeVisible();

    // Typing and pressing Enter selects and dispatches the permitted route.
    const aiInput = screen.getByRole("combobox", { name: "ค้นหา" });
    fireEvent.change(aiInput, { target: { value: "วันนี้" } });
    const option = await screen.findByRole("option", { name: "วันนี้" });
    fireEvent.click(option);
    await waitFor(() => expect(harness.push).toHaveBeenCalledWith("/hr/today"));
  });

  it("caches a chunk that finishes while closed so reopening renders results immediately", async () => {
    armGate();
    const { GlobalSearchProvider, useSearchControls } = await loadFreshSearch();

    function Trigger() {
      const controls = useSearchControls();
      return (
        <button type="button" onClick={() => controls?.open("SEARCH")}>
          Open search
        </button>
      );
    }

    renderWithIntl(
      <GlobalSearchProvider>
        <Trigger />
      </GlobalSearchProvider>,
      { locale: "en" },
    );

    const trigger = screen.getByRole("button", { name: "Open search" });
    trigger.focus();
    fireEvent.click(trigger);
    const input = screen.getByRole("combobox", { name: "Search" });
    await waitFor(() => expect(input).toHaveFocus());
    await waitFor(() => expect(harness.requested).toHaveBeenCalledOnce());
    fireEvent.change(input, { target: { value: "pending text" } });

    // Close with Escape (clear, then dismiss) while chunk is still pending.
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(trigger).toHaveFocus());

    // Chunk finishes resolving while closed.
    act(() => harness.release());
    await act(async () => {
      await harness.settled;
      await Promise.resolve();
    });

    // Reopen via shortcut: cached module renders listbox immediately with fresh query.
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const reopened = screen.getByRole("combobox", { name: "Search" });
    expect(reopened).toHaveValue("");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(harness.requested).toHaveBeenCalledOnce();
  });

  it("recovers cleanly on reopen after a first-load chunk failure", async () => {
    harness.mode = "reject";
    armGate();
    const { GlobalSearchProvider, useSearchControls } = await loadFreshSearch();

    function Trigger() {
      const controls = useSearchControls();
      return (
        <button type="button" onClick={() => controls?.open("SEARCH")}>
          Open search
        </button>
      );
    }

    renderWithIntl(
      <GlobalSearchProvider>
        <Trigger />
      </GlobalSearchProvider>,
      { locale: "en" },
    );

    const trigger = screen.getByRole("button", { name: "Open search" });
    trigger.focus();
    fireEvent.click(trigger);

    const input = screen.getByRole("combobox", { name: "Search" });
    await waitFor(() => expect(input).toHaveFocus());
    await waitFor(() => expect(harness.requested).toHaveBeenCalledTimes(1));
    fireEvent.change(input, { target: { value: "Today" } });

    act(() => harness.release());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Search could not load",
    );
    expect(input).toHaveValue("Today");

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(input).toHaveValue("Today");
    expect(harness.requested).toHaveBeenCalledTimes(1);

    // Escape clears, then closes and returns focus to opener.
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(trigger).toHaveFocus());

    // Reopening retries the failed chunk and succeeds.
    harness.mode = "resolve";
    fireEvent.click(trigger);
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    expect(harness.requested).toHaveBeenCalledTimes(2);
    const reopened = screen.getByRole("combobox", { name: "Search" });
    fireEvent.change(reopened, { target: { value: "Today" } });
    await screen.findByRole("option", { name: "Today" });
    fireEvent.keyDown(reopened, { key: "Enter" });
    await waitFor(() => expect(harness.push).toHaveBeenCalledWith("/hr/today"));
  });
});
