import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import {
  useSyncExternalStore,
  type ComponentProps,
  type MouseEvent,
} from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

/**
 * UX-028: one Approvals list. Its type, site, search and range follow the
 * URL, so opening a request on its existing detail route and native Back
 * restore the same filtered list; Forward returns to the record.
 */
const state = vi.hoisted(() => ({
  query: vi.fn(),
  revoked: false,
  dense: false,
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) =>
      args === "skip" ? undefined : state.query(name(reference), args),
    useMutation: getTestMutation,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: ["hr.self.access", "hr.team.review"],
    timezoneSupported: true,
    timezone: "Asia/Bangkok",
    today: "2026-10-12",
    identityKey: "approvals-org:reviewer",
    sites: [],
  }),
  useHrCan: () => true,
}));
const subscribe = (listener: () => void) => {
  window.addEventListener("app-query-state", listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener("app-query-state", listener);
    window.removeEventListener("popstate", listener);
  };
};
vi.mock("next/navigation", () => ({
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(subscribe, () => window.location.search),
    ),
}));
vi.mock("@/i18n/navigation", () => {
  const locale = () => window.location.pathname.split("/")[1] ?? "en";
  function navigate(href: string, mode: "pushState" | "replaceState") {
    window.history[mode]({}, "", `/${locale()}${href}`);
    window.dispatchEvent(new Event("app-query-state"));
  }
  const router = {
    push: (href: string) => navigate(href, "pushState"),
    replace: (href: string) => navigate(href, "replaceState"),
    back: () => window.history.back(),
    forward: () => window.history.forward(),
  };
  return {
    Link: ({ href, onClick, ...props }: ComponentProps<"a">) => (
      <a
        {...props}
        href={href}
        onClick={(event: MouseEvent<HTMLAnchorElement>) => {
          onClick?.(event);
          event.preventDefault();
          navigate(String(href), "pushState");
        }}
      />
    ),
    useRouter: () => router,
  };
});

import { hrRefs } from "@/lib/convex/hrApi";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { HrApprovalsScreen } from "./ApprovalsScreen";
import { formatBusinessDate } from "./format";
import { HrReviewScreen } from "./ReviewScreen";

const envelope = (value: unknown) => ({ ok: true, value });
const pageName = getFunctionName(hrRefs.approvalsPage);
const summaryName = getFunctionName(hrRefs.reviewSummary);
const leave = (id: string, kind: "LEAVE" | "CANCELLATION", from: string) => ({
  kind,
  _id: id,
  type: "ANNUAL",
  from,
  to: from,
  status: kind === "LEAVE" ? "PENDING" : "CANCELLATION_REQUESTED",
  employeeName: `Employee ${id}`,
  employeeCode: `EMP-${id}`,
});
const days = {
  kind: "DAYS",
  employeeId: "e7",
  employeeName: "Somsak",
  employeeCode: "EMP-007",
  siteCode: "HQ",
  items: [
    {
      businessDate: "2026-10-09",
      status: "EXCEPTION",
      issue: "PENDING_CORRECTION",
      disposition: null,
      revision: 1,
      certified: false,
    },
  ],
};

// A full page: 20 employees, each with 22 open days of a month.
const denseGroups = Array.from({ length: 20 }, (_, employee) => ({
  kind: "DAYS",
  employeeId: `e${employee}`,
  employeeName: `Worker ${employee}`,
  employeeCode: `W-${employee}`,
  siteCode: "HQ",
  items: Array.from({ length: 22 }, (_, day) => ({
    businessDate: `2026-09-${String(30 - day).padStart(2, "0")}`,
    status: "EXCEPTION",
    issue: "MISSING_END",
    disposition: null,
    revision: 1,
    certified: false,
  })),
}));

function App() {
  const path = useSyncExternalStore(subscribe, () => window.location.pathname);
  return /^\/(en|th)\/hr\/approvals$/.test(path) ? (
    <main key="list">
      <HrApprovalsScreen />
    </main>
  ) : (
    <main key={path}>
      {/\/(en|th)\/hr\/review$/.test(path) ? (
        <HrReviewScreen />
      ) : (
        <p>Detail {path}</p>
      )}
    </main>
  );
}
const lastArgs = () =>
  state.query.mock.calls
    .filter(([called]) => called === pageName)
    .at(-1)?.[1] as Record<string, unknown> | undefined;
async function nativeHistory(step: "back" | "forward") {
  await act(async () => {
    const pop = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    window.history[step]();
    await pop;
  });
}

beforeEach(() => {
  state.revoked = false;
  state.dense = false;
  state.query.mockReset();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/en/hr/today");
  state.query.mockImplementation((name: string, args: { type?: string }) => {
    if (name === summaryName)
      return envelope({
        ok: true,
        leave: 2,
        leavePending: 1,
        cancellations: 1,
        corrections: 1,
        complete: true,
      });
    if (
      name === pageName &&
      state.revoked &&
      (args as { warehouseId?: string }).warehouseId !== undefined
    )
      return envelope({ ok: false, code: "SITE_UNAVAILABLE" });
    if (name === pageName)
      return envelope({
        ok: true,
        status: "ready",
        isDone: true,
        continueCursor: "",
        scanned: 1,
        today: "2026-10-12",
        page: state.dense
          ? denseGroups
          : args.type === "LEAVE"
            ? [leave("l1", "LEAVE", "2026-10-13")]
            : [
                leave("l1", "LEAVE", "2026-10-13"),
                leave("c1", "CANCELLATION", "2026-10-20"),
                days,
              ],
      });
    return undefined;
  });
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/en/hr/today");
});

describe("approvals inbox", () => {
  it("keeps a partial date draft until both Approvals bounds are valid", async () => {
    window.history.pushState(
      {},
      "",
      "/en/hr/approvals?type=CORRECTION&q=som&from=2026-10-08&to=2026-10-10#inbox",
    );
    renderWithIntl(<App />, { locale: "en", workspace: false });
    const from = screen.getByRole("textbox", { name: "From" });
    const to = screen.getByRole("textbox", { name: "To" });
    fireEvent.change(to, { target: { value: "2026-10-0" } });
    expect(to).toHaveValue("2026-10-0");
    fireEvent.change(to, { target: { value: "2026-10-02" } });
    fireEvent.blur(to);
    expect(to).toHaveValue("2026-10-02");
    expect(lastArgs()).toMatchObject({ from: "2026-10-08", to: "2026-10-10" });
    fireEvent.change(from, { target: { value: "2026-09-29" } });
    await waitFor(() =>
      expect(lastArgs()).toMatchObject({
        type: "CORRECTION",
        search: "som",
        from: "2026-09-29",
        to: "2026-10-02",
      }),
    );
    expect(window.location.hash).toBe("#inbox");
    await nativeHistory("back");
    expect(from).toHaveValue("2026-10-08");
    expect(to).toHaveValue("2026-10-10");
  });

  it("Review's mobile Back to the list restores the filtered Approvals origin", async () => {
    const release = trackAppHistory();
    const origin =
      "/th/hr/approvals?type=CORRECTION&site=w1&q=som&from=2026-10-08&to=2026-10-10#inbox";
    const address = () =>
      window.location.pathname + window.location.search + window.location.hash;
    try {
      window.history.pushState({}, "", origin);
      renderWithIntl(<App />, { locale: "en", workspace: false });
      fireEvent.click(screen.getByRole("link", { name: /Somsak/ }));
      expect(address()).toBe(
        "/th/hr/review?employee=e7&date=2026-10-09&focus=decision",
      );
      const close = () =>
        fireEvent.click(
          screen.getByRole("button", { name: "Back to the list" }),
        );
      close();
      await waitFor(() => expect(address()).toBe(origin));
      expect(lastArgs()).toMatchObject({
        type: "CORRECTION",
        warehouseId: "w1",
      });
      await nativeHistory("forward");
      await nativeHistory("back");
      expect(address()).toBe(origin);
      await nativeHistory("back");
      expect(address()).toBe("/en/hr/today");
    } finally {
      release();
    }
  });

  it("Approvals shows one row per employee on a full page and opens each day with Back to the filtered list", async () => {
    state.dense = true;
    const release = trackAppHistory();
    onTestFinished(release);
    const origin =
      "/en/hr/approvals?type=OPEN_DAY&q=worker&from=2026-09-01&to=2026-09-30#inbox";
    window.history.pushState({}, "", origin);
    renderWithIntl(<App />, { locale: "en", workspace: false });
    const list = screen.getByRole("list", { name: "Waiting for approval" });
    // The page size bounds the rows: 20 employees, not 440 day cards.
    expect(list.children).toHaveLength(20);
    const row = within(list).getByText("Worker 3 · W-3");
    expect(row.closest("details")).not.toHaveAttribute("open");
    expect(
      within(row.closest("summary")!).getByText(
        `22 open days · ${formatBusinessDate("2026-09-09", "en", { short: true })} – ${formatBusinessDate("2026-09-30", "en", { short: true })}`,
      ),
    ).toBeInTheDocument();
    fireEvent.click(row);
    expect(row.closest("details")).toHaveAttribute("open");
    const days = screen.getByRole("list", { name: "Worker 3's open days" });
    const links = within(days).getAllByRole("link");
    expect(links).toHaveLength(22);
    expect(links[0]).toHaveAccessibleName(/^Worker 3 ·/);
    const day = links.find(
      (link) =>
        link.getAttribute("href") ===
        "/hr/review?employee=e3&date=2026-09-20&focus=decision",
    )!;
    const address = () =>
      window.location.pathname + window.location.search + window.location.hash;
    act(() => day.click());
    expect(address()).toBe(
      "/en/hr/review?employee=e3&date=2026-09-20&focus=decision",
    );
    // Review's mobile Back to the list, then native Forward and Back.
    fireEvent.click(screen.getByRole("button", { name: "Back to the list" }));
    await waitFor(() => expect(address()).toBe(origin));
    await nativeHistory("forward");
    expect(window.location.pathname).toBe("/en/hr/review");
    await nativeHistory("back");
    expect(address()).toBe(origin);
    expect(lastArgs()).toMatchObject({
      type: "OPEN_DAY",
      search: "worker",
      from: "2026-09-01",
      to: "2026-09-30",
    });
  });

  it("wraps a 100-character unbroken employee name so its code is never pushed out of the row", () => {
    const long = "ส".repeat(100);
    state.query.mockImplementation((name: string) =>
      name === pageName
        ? envelope({
            ok: true,
            status: "ready",
            isDone: true,
            continueCursor: "",
            scanned: 1,
            today: "2026-10-12",
            page: [
              { ...days, employeeName: long },
              { ...leave("l9", "LEAVE", "2026-10-13"), employeeName: long },
            ],
          })
        : undefined,
    );
    window.history.pushState({}, "", "/th/hr/approvals");
    renderWithIntl(<App />, { locale: "th", workspace: false });
    for (const code of ["EMP-007", "EMP-l9"]) {
      const label = screen.getByText(`${long} · ${code}`);
      // Collapsed rows have no room to scroll sideways: the label breaks.
      expect(label).toHaveClass("wrap-anywhere");
      expect(label.parentElement).toHaveClass("min-w-0");
    }
  });

  it("lists every kind of waiting work behind plain type chips", () => {
    window.history.pushState({}, "", "/en/hr/approvals");
    renderWithIntl(<App />, { locale: "en", workspace: false });
    // Unscoped global totals never sit beside a filter as if they were the
    // list's own count.
    for (const name of ["Leave", "Leave cancellation", "Time correction"])
      expect(screen.getByRole("radio", { name })).toBeInTheDocument();
    expect(state.query.mock.calls.some(([name]) => name === summaryName)).toBe(
      false,
    );
    expect(screen.getByRole("link", { name: /Employee l1/ })).toHaveAttribute(
      "href",
      "/hr/leave/review/l1",
    );
    expect(screen.getByRole("link", { name: /Employee c1/ })).toHaveTextContent(
      "Leave cancellation",
    );
    expect(screen.getByRole("link", { name: /Somsak/ })).toHaveAttribute(
      "href",
      "/hr/review?employee=e7&date=2026-10-09&focus=decision",
    );
    // The day list covers the default two-week range.
    expect(lastArgs()).toMatchObject({ from: "2026-09-29", to: "2026-10-12" });
  });

  it.each([
    ["en", "Leave"],
    ["th", "ลา"],
  ] as const)(
    "Approvals type filter -> record -> native Back restores the %s filtered list",
    async (locale, leaveType) => {
      window.history.pushState({}, "", `/${locale}/hr/approvals?view=1#inbox`);
      renderWithIntl(<App />, { locale, workspace: false });
      fireEvent.click(screen.getByRole("radio", { name: leaveType }));
      await waitFor(() => expect(lastArgs()).toMatchObject({ type: "LEAVE" }));
      expect(
        Object.fromEntries(new URLSearchParams(window.location.search)),
      ).toEqual({ view: "1", type: "LEAVE" });
      const listUrl = `${window.location.pathname}${window.location.search}`;
      act(() => {
        screen.getByRole("link", { name: /Employee l1/ }).click();
      });
      expect(window.location.pathname).toBe(`/${locale}/hr/leave/review/l1`);
      await nativeHistory("back");
      expect(`${window.location.pathname}${window.location.search}`).toBe(
        listUrl,
      );
      expect(window.location.hash).toBe("#inbox");
      await waitFor(() => expect(lastArgs()).toMatchObject({ type: "LEAVE" }));
      expect(screen.getByRole("radio", { name: leaveType })).toBeChecked();
      await nativeHistory("forward");
      expect(window.location.pathname).toBe(`/${locale}/hr/leave/review/l1`);
    },
  );

  it("Approvals with a revoked workplace in the URL shows all workplaces on request, keeping other filters and real Back", async () => {
    const stale = "/en/hr/approvals?site=w-gone&type=LEAVE&q=som#inbox";
    window.history.pushState({}, "", stale);
    const view = renderWithIntl(<App />, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    expect(lastArgs()).toMatchObject({ warehouseId: "w-gone", type: "LEAVE" });
    expect(screen.queryByTestId("hr-site-refusal")).toBeNull();
    // The grant is revoked while the list is open.
    state.revoked = true;
    view.rerender(<App />);
    // Only one workplace: there is no site picker to change it.
    expect(screen.queryByLabelText("Workplace")).toBeNull();
    fireEvent.click(
      await screen.findByRole("button", { name: "Show all workplaces" }),
    );
    expect(
      Object.fromEntries(new URLSearchParams(window.location.search)),
    ).toEqual({ type: "LEAVE", q: "som" });
    expect(window.location.hash).toBe("#inbox");
    await waitFor(() => expect(lastArgs()).not.toHaveProperty("warehouseId"));
    expect(lastArgs()).toMatchObject({ type: "LEAVE", search: "som" });
    expect(screen.queryByTestId("hr-site-refusal")).toBeNull();
    // Real Back returns to the link as it was.
    await nativeHistory("back");
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe(stale);
    expect(await screen.findByTestId("hr-site-refusal")).toBeInTheDocument();
  });
});
