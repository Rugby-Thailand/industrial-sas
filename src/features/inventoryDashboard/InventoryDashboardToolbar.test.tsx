import {
  server,
  laterVisit,
  flushQueries,
  nativeBack,
  READ,
  NOW,
  SIAM,
} from "@tests/fixtures/inventory-ui";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../../convex/model/dashboard/settings";
import { InventoryDashboardScreen } from "./InventoryDashboardScreen";

const PREVIOUS = "/en/finished-goods";
const DASHBOARD = "/en/finished-goods/dashboard";
const SUMMARY =
  "What is late or stuck, where space is running out, and how the warehouse is trending.";

// The page frame only: widgets wait on reads this file leaves unanswered.
const reads: Record<string, (args: Record<string, unknown>) => unknown> = {
  "dashboard/settings:get": () => ({
    settings: DEFAULT_DASHBOARD_SETTINGS,
    version: 0,
    timezone: "Asia/Bangkok",
    hasPalletJobs: false,
  }),
  "dashboard/layouts:get": () => ({
    own: { tabs: null, version: 0 },
    warehouseDefault: { tabs: null, version: 0 },
  }),
  "dashboard/views:list": () => ({ views: [] }),
  "dashboard/space:zones": () => ({
    ok: true,
    period: { from: "2026-12-01", to: "2026-12-12" },
    zoneFullPct: 95,
    occupancyReady: true,
    historyStartedOn: null,
    historyCapped: false,
    unappliedFilters: [],
    hasPlacements: true,
    buildings: [],
    floors: [],
    zones: [],
  }),
  "dashboard/stock:customers": (args) => ({
    ok: true,
    customers: [],
    capped: false,
    selected: ((args["selected"] as string[] | undefined) ?? []).map((id) => ({
      id,
      name: "Siam Steel",
    })),
    unknownIds: [],
  }),
};

const link = (state: object | null, extra = "?other=keep#top") =>
  state === null
    ? `${DASHBOARD}${extra}`
    : `${DASHBOARD}?d=${encodeURIComponent(JSON.stringify(state))}&${extra.slice(1)}`;
/** A dashboard reached from another app page, so Back has somewhere to go. */
function openFrom(url = link(null)) {
  history.replaceState({ appNavigationIndex: 0 }, "", PREVIOUS);
  history.pushState({ appNavigationIndex: 1 }, "", url);
}
/** A dashboard opened directly: a bookmark or a shared link. */
const openDirect = (url = link(null)) =>
  history.replaceState({ appNavigationIndex: 0 }, "", url);

let stop: (() => void) | undefined;
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  server.answers = reads;
  localStorage.clear();
  openFrom();
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  stop?.();
});

async function render(locale: "en" | "th" = "en") {
  stop = trackAppHistory();
  const result = renderWithIntl(
    <EffectiveGrantsProvider value={{ ready: true, grantedCodes: [READ] }}>
      <InventoryDashboardScreen />
    </EffectiveGrantsProvider>,
    { finishedGoodsWorkflow: "inventoryDashboard", locale, workspace: false },
  );
  await flushQueries();
  return result;
}

const linkState = () => {
  const value = new URLSearchParams(location.search).get("d");
  return value ? JSON.parse(value) : null;
};
/** Everything this browser remembers, as one string. */
const remembered = () =>
  Array.from(
    { length: localStorage.length },
    (_, index) => localStorage.getItem(localStorage.key(index) ?? "") ?? "",
  ).join(" ");
const historyIndex = () =>
  (history.state as { appNavigationIndex?: number } | null)?.appNavigationIndex;
const button = (name: string | RegExp, root: HTMLElement = document.body) =>
  within(root).getByRole("button", { name });
const tab = (name: string) =>
  screen.getByRole("tab", { name: new RegExp(`^${name}`) });
const period = () => button(/ · (Period|ช่วงเวลา): /);
const pageHeader = () =>
  screen.getByRole("heading", { level: 1 }).closest("header")!;

describe("page header", () => {
  it("shows the title alone, the description behind ⓘ and Customize as an icon", async () => {
    await render();
    expect(
      screen.getByRole("heading", { level: 1, name: "Inventory dashboard" }),
    ).toBeVisible();
    const header = pageHeader();
    expect(screen.queryByText(SUMMARY)).toBeNull();
    expect(button("Customize dashboard", header)).toBeVisible();

    fireEvent.click(button("About this page", header));
    const about = screen.getByRole("dialog", { name: "Inventory dashboard" });
    expect(within(about).getByText(SUMMARY)).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(location.pathname).toBe(DASHBOARD);
  });
});

describe("toolbar", () => {
  it("puts filters, the period and saved views on one row, with no chip row while nothing is filtered", async () => {
    await render();
    const toolbar = screen.getByRole("toolbar", { name: "Filters and period" });
    expect(button("Filters", toolbar).textContent).toBe("");
    expect(button("Previous period", toolbar)).toBeEnabled();
    expect(period()).toHaveAccessibleName(
      "Dec 2026 · Period: December 2026 · to date. Change period",
    );
    expect(button("Saved views", toolbar)).toBeVisible();
    expect(screen.queryByRole("group", { name: "Active filters" })).toBeNull();
  });

  it("counts filters on the badge and lists them in one chip row that Clear empties", async () => {
    openFrom(link({ customers: [SIAM], lateOnly: true }));
    await render();
    const filters = button("Filters (2 on)");
    expect(filters).toHaveTextContent("2");
    const chips = screen.getByRole("group", { name: "Active filters" });
    expect(
      within(chips).getAllByRole("button", { name: /^Remove filter: / }),
    ).toHaveLength(2);
    // Active filters wear the light selected look.
    expect(button("Remove filter: Siam Steel", chips)).toHaveClass(
      "border-link",
      "bg-selected",
      "text-link",
    );

    // Focus moves to the next chip, not to the page.
    fireEvent.click(button("Remove filter: Siam Steel", chips));
    expect(linkState()).toEqual({ lateOnly: true });
    expect(filters).toHaveAccessibleName("Filters (1 on)");
    expect(filters).toHaveTextContent("1");
    await waitFor(() =>
      expect(button("Remove filter: Late", chips)).toHaveFocus(),
    );

    fireEvent.click(button("Clear", chips));
    expect(linkState()).toBeNull();
    expect(screen.queryByRole("group", { name: "Active filters" })).toBeNull();
    expect(filters).toHaveAccessibleName("Filters");
    expect(filters.textContent).toBe("");
    await waitFor(() => expect(filters).toHaveFocus());
  });

  it("names the icons in Thai and keeps the period chip short", async () => {
    openFrom(link({ customers: [SIAM], lateOnly: true }));
    await render("th");
    expect(button("ตัวกรอง (ใช้อยู่ 2)")).toBeVisible();
    expect(button("ปรับแต่งแดชบอร์ด")).toBeVisible();
    expect(button("มุมมองที่บันทึกไว้")).toBeVisible();
    expect(
      button("ล้าง", screen.getByRole("group", { name: "ตัวกรองที่ใช้อยู่" })),
    ).toBeVisible();
    expect(period()).toHaveTextContent(/^ธ\.ค\. 69$/);
    expect(period()).toHaveAccessibleName(
      "ธ.ค. 69 · ช่วงเวลา: ธันวาคม 2569 · ถึงวันนี้ เปลี่ยนช่วงเวลา",
    );
  });

  it("names a cycle across New Year by day and month only", async () => {
    // 10:00 on 27 December 2026 in Bangkok: the January cycle has started.
    vi.mocked(Date.now).mockReturnValue(Date.UTC(2026, 11, 27, 3));
    openFrom(link({ period: { mode: "cycle", year: 2027, month: 1 } }));
    await render("th");
    expect(period().textContent?.replace(/\s+/gu, " ")).toBe(
      "26 ธ.ค. – 25 ม.ค.",
    );
    expect(within(period()).getByTitle("ถึงวันนี้")).toBeInTheDocument();
    expect(period()).toHaveAccessibleName(
      /^26 ธ\.ค\.\s–\s25 ม\.ค\. · ช่วงเวลา: 26 ธ\.ค\. 2569\s–\s25 ม\.ค\. 2570 · ถึงวันนี้ เปลี่ยนช่วงเวลา$/u,
    );
  });

  it("steps the period chip with ‹ ›, never past today, and marks the period to date", async () => {
    await render();
    expect(period()).toHaveTextContent(/^Dec 2026$/);
    expect(within(period()).getByTitle("To date")).toBeInTheDocument();
    expect(button("Next period")).toBeDisabled();

    fireEvent.click(button("Previous period"));
    expect(period()).toHaveTextContent(/^Nov 2026$/);
    expect(period()).toHaveAccessibleName(
      "Nov 2026 · Period: November 2026. Change period",
    );
    expect(within(period()).queryByTitle("To date")).toBeNull();
    expect(linkState()).toEqual({
      period: { mode: "month", year: 2026, month: 11 },
    });

    fireEvent.click(button("Next period"));
    expect(period()).toHaveTextContent(/^Dec 2026$/);
    expect(button("Next period")).toBeDisabled();
  });
});

describe("filter sheet focus", () => {
  it("focuses the sheet, not the customer search, and returns focus to the filter icon", async () => {
    await render();
    for (const close of ["Cancel", "Apply"] as const) {
      button("Filters").focus();
      fireEvent.click(button("Filters"));
      const sheet = screen.getByRole("dialog", { name: "Filters" });
      // A phone keyboard would cover the choices and the apply button.
      await waitFor(() => expect(sheet).toHaveFocus());
      expect(
        within(sheet).getByRole("textbox", { name: "Search customer…" }),
      ).not.toHaveFocus();
      if (close === "Apply") {
        fireEvent.click(button("Late jobs only", sheet));
        fireEvent.click(button(/^Show /, sheet));
      } else fireEvent.click(button("Cancel", sheet));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(button(/^Filters/)).toHaveFocus());
    }
  });
});

describe("Back", () => {
  async function changeEverything() {
    fireEvent.click(tab("Delivery"));
    fireEvent.click(button("Previous period"));
    fireEvent.click(button("Remove filter: Siam Steel"));
    expect(linkState()).toEqual({
      tab: "delivery",
      period: { mode: "month", year: 2026, month: 11 },
    });
    // One entry for the page, however much changed in it.
    expect(historyIndex()).toBe(1);
    expect(location.search).toContain("other=keep");
    expect(location.hash).toBe("#top");
  }

  it("leaves the dashboard after tab, period and filter changes (native Back)", async () => {
    openFrom(link({ customers: [SIAM] }));
    await render();
    await changeEverything();
    await nativeBack();
    expect(location.pathname).toBe(PREVIOUS);
  });

  it("leaves the dashboard after tab, period and filter changes (header Back)", async () => {
    openFrom(link({ customers: [SIAM] }));
    await render();
    await changeEverything();
    fireEvent.click(button("Back", pageHeader()));
    await waitFor(() => expect(location.pathname).toBe(PREVIOUS));
  });

  it("shows no Back arrow on a directly opened dashboard, even after a tab switch", async () => {
    openDirect();
    await render();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    fireEvent.click(tab("Delivery"));
    fireEvent.click(button("Previous period"));
    expect(linkState()).toEqual({
      tab: "delivery",
      period: { mode: "month", year: 2026, month: 11 },
    });
    expect(historyIndex()).toBe(0);
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("keeps a direct Thai link's locale, other query and hash through changes", async () => {
    openDirect(
      `/th/finished-goods/dashboard?d=${encodeURIComponent(JSON.stringify({ tab: "delivery" }))}&other=keep#top`,
    );
    await render("th");
    expect(tab("การส่ง")).toHaveAttribute("aria-selected", "true");
    fireEvent.click(tab("วันนี้"));
    expect(linkState()).toBeNull();
    expect(location.pathname).toBe("/th/finished-goods/dashboard");
    expect(location.search).toBe("?other=keep");
    expect(location.hash).toBe("#top");
    expect(historyIndex()).toBe(0);
  });

  /** Late jobs only, applied from the filter sheet. */
  async function applyLateOnly() {
    fireEvent.click(button("Filters"));
    const sheet = screen.getByRole("dialog", { name: "Filters" });
    fireEvent.click(button("Late jobs only", sheet));
    fireEvent.click(button(/^Show /, sheet));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }

  it("applies the filter sheet in the page's own entry: the link carries it and one Back leaves", async () => {
    await render();
    await applyLateOnly();
    expect(linkState()).toEqual({ lateOnly: true });
    expect(button("Remove filter: Late")).toBeVisible();
    // The sheet's entry was given back before the link changed.
    expect(historyIndex()).toBe(1);
    expect(location.search).not.toContain("overlay");
    expect(location.search).toContain("other=keep");
    expect(location.hash).toBe("#top");
    await nativeBack();
    expect(location.pathname).toBe(PREVIOUS);
  });

  it("leaves with the header Back after applying the filter sheet", async () => {
    await render();
    await applyLateOnly();
    expect(linkState()).toEqual({ lateOnly: true });
    fireEvent.click(button("Back", pageHeader()));
    await waitFor(() => expect(location.pathname).toBe(PREVIOUS));
  });

  it("changes nothing when the filter sheet closes without Apply", async () => {
    await render();
    const before = location.href;
    for (const close of ["Cancel", "Close filters", "Back"] as const) {
      fireEvent.click(button("Filters"));
      const sheet = screen.getByRole("dialog", { name: "Filters" });
      fireEvent.click(button("Late jobs only", sheet));
      if (close === "Back") await nativeBack();
      else fireEvent.click(button(close, sheet));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      // The sheet gives its entry back: the same link, the same entry.
      await waitFor(() => expect(location.href).toBe(before));
      expect(historyIndex()).toBe(1);
      expect(
        screen.queryByRole("group", { name: "Active filters" }),
      ).toBeNull();
    }
    expect(localStorage.length).toBe(0);
    await nativeBack();
    expect(location.pathname).toBe(PREVIOUS);
  });

  it("reproduces the screen from a copied link, whatever this browser remembers", async () => {
    await render();
    await applyLateOnly();
    const copied = location.pathname + location.search + location.hash;
    cleanup();
    stop?.();
    // Then this browser comes to remember other filters: Siam Steel,
    // applied from the sheet.
    localStorage.clear();
    laterVisit();
    server.answers = {
      ...reads,
      "dashboard/stock:customers": (args) => ({
        ...(reads["dashboard/stock:customers"]!(args) as object),
        customers: [{ id: SIAM, name: "Siam Steel" }],
      }),
    };
    openFrom();
    await render();
    fireEvent.click(button("Filters"));
    await flushQueries();
    const sheet = screen.getByRole("dialog", { name: "Filters" });
    fireEvent.click(button("Siam Steel", sheet));
    fireEvent.click(button(/^Show /, sheet));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await flushQueries();
    expect(button("Remove filter: Siam Steel")).toBeVisible();
    expect(remembered()).toContain(SIAM);
    cleanup();
    stop?.();
    // The copied link wins over what this browser remembers.
    openDirect(copied);
    await render();
    expect(button("Remove filter: Late")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Remove filter: Siam Steel" }),
    ).toBeNull();
    expect(linkState()).toEqual({ lateOnly: true });
    expect(remembered()).toContain(SIAM);
  });

  it("writes remembered filters into a bare link's own entry, and one Back still leaves", async () => {
    await render();
    await applyLateOnly();
    cleanup();
    stop?.();
    // The menu link: no filters in it, Late remembered.
    openFrom();
    const entries = history.length;
    await render();
    expect(button("Remove filter: Late")).toBeVisible();
    await waitFor(() => expect(linkState()).toEqual({ lateOnly: true }));
    expect(history.length).toBe(entries);
    expect(historyIndex()).toBe(1);
    expect(location.search).toContain("other=keep");
    expect(location.hash).toBe("#top");
    await nativeBack();
    expect(location.pathname).toBe(PREVIOUS);
  });

  it("writes remembered filters into a bookmark's link without adding an entry", async () => {
    await render();
    await applyLateOnly();
    cleanup();
    stop?.();
    openDirect();
    const entries = history.length;
    await render();
    await waitFor(() => expect(linkState()).toEqual({ lateOnly: true }));
    expect(button("Remove filter: Late")).toBeVisible();
    expect(history.length).toBe(entries);
    expect(historyIndex()).toBe(0);
  });

  it("closes an open sheet first, then leaves the dashboard", async () => {
    await render();
    fireEvent.click(button("Filters"));
    expect(screen.getByRole("dialog", { name: "Filters" })).toBeVisible();
    expect(historyIndex()).toBe(2);
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(location.pathname).toBe(DASHBOARD);
    expect(historyIndex()).toBe(1);

    fireEvent.click(period());
    expect(screen.getByRole("dialog", { name: "Period" })).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(location.pathname).toBe(DASHBOARD);

    await nativeBack();
    expect(location.pathname).toBe(PREVIOUS);
  });
});
