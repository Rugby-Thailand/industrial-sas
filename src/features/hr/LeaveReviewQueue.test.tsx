import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import {
  useSyncExternalStore,
  type ComponentProps,
  type MouseEvent,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { chooseOption } from "@tests/fixtures/select-control";

/**
 * UX-141 / UX-142: the leave review queue keeps its type filter in the URL
 * across opening a record and native Back, shows when each leave starts,
 * and shows the balance after the decision and same-site overlap.
 */

const state = vi.hoisted(() => ({ query: vi.fn() }));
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
    identityKey: "leave-queue-org:reviewer",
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
import { HrLeaveReviewScreen } from "./LeaveReviewScreen";
import { daysUntil } from "./reviewDates";

const envelope = (value: unknown) => ({ ok: true, value });
const request = (
  id: string,
  type: string,
  from: string,
  status = "PENDING",
) => ({
  _id: id,
  employeeId: `employee-${id}`,
  warehouseId: "site-1",
  type,
  from,
  to: from,
  dates: [from],
  days: 1,
  paidDays: 1,
  payPercent: 100,
  reason: "Family appointment",
  status,
  version: 1,
  history: [],
  submittedAt: 1,
  updatedAt: 1,
  employeeName: `Employee ${id}`,
  employeeCode: `EMP-${id}`,
});
const page = (rows: readonly unknown[]) => ({
  ok: true,
  status: "ready",
  page: rows,
  isDone: true,
  continueCursor: "",
  scanned: rows.length,
});
const queueName = getFunctionName(hrRefs.leaveQueuePage);
const contextName = getFunctionName(hrRefs.leaveReviewContext);

function App() {
  const path = useSyncExternalStore(subscribe, () => window.location.pathname);
  return /^\/(en|th)\/hr\/leave\/review$/.test(path) ? (
    <main key="list">
      <HrLeaveReviewScreen />
    </main>
  ) : (
    <main key={path}>
      <p>Detail {path}</p>
    </main>
  );
}
const lastArgs = (name: string) =>
  state.query.mock.calls.filter(([called]) => called === name).at(-1)?.[1] as
    Record<string, unknown> | undefined;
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
  state.query.mockReset();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/en/hr/today");
  state.query.mockImplementation(
    (name: string, args: { type?: string; leaveRequestId?: string }) => {
      if (name === queueName)
        return envelope(
          page(
            args.type === "SICK"
              ? [request("sick", "SICK", "2026-10-13")]
              : [
                  request("sick", "SICK", "2026-10-13"),
                  request("annual", "ANNUAL", "2026-11-16"),
                  request("late", "ANNUAL", "2026-10-05"),
                  request(
                    "cancel",
                    "ANNUAL",
                    "2026-10-12",
                    "CANCELLATION_REQUESTED",
                  ),
                ],
          ),
        );
      if (name === contextName)
        return envelope({
          ok: true,
          today: "2026-10-12",
          balance:
            args.leaveRequestId === "sick"
              ? null
              : {
                  type: "ANNUAL",
                  granted: 6,
                  used: 1,
                  reserved: 2,
                  periodEnd: "2027-01-01",
                },
          overlap:
            args.leaveRequestId === "annual"
              ? { approved: 2, pending: 1, complete: true, self: "PENDING" }
              : { approved: 0, pending: 0, complete: true },
        });
      return undefined;
    },
  );
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/en/hr/today");
});

describe("leave review queue", () => {
  it("counts calendar days until a leave starts", () => {
    expect(daysUntil("2026-10-12", "2026-10-12")).toBe(0);
    expect(daysUntil("2026-10-12", "2026-10-13")).toBe(1);
    expect(daysUntil("2026-10-12", "2026-11-16")).toBe(35);
    expect(daysUntil("2026-10-12", "2026-10-05")).toBe(-7);
  });

  it("keeps quick decisions unavailable while the review context loads or is refused", () => {
    let answer: unknown = undefined;
    state.query.mockImplementation((name: string) =>
      name === queueName
        ? envelope(page([request("annual", "ANNUAL", "2026-10-20")]))
        : name === contextName
          ? answer
          : undefined,
    );
    window.history.pushState({}, "", "/en/hr/leave/review");
    const view = renderWithIntl(<App />, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    expect(screen.getByTestId("leave-review-context-loading")).toBeVisible();
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    answer = envelope({ ok: false, code: "NOT_FOUND" });
    view.rerender(<App />);
    expect(screen.getByTestId("hr-error")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    answer = envelope({
      ok: true,
      today: "2026-10-12",
      balance: null,
      overlap: { approved: 0, pending: 0, complete: true },
    });
    view.rerender(<App />);
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    // UX-142's open-the-record threshold is held without a business policy:
    // a large or partial overlap still allows the quick decision.
    answer = envelope({
      ok: true,
      today: "2026-10-12",
      balance: null,
      overlap: { approved: 30, pending: 25, complete: false },
    });
    view.rerender(<App />);
    expect(
      screen.getByText(
        "At least 55 people you review here are off on these dates (30 approved · 25 pending)",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("shows when each leave starts, the balance after the decision and same-site overlap", () => {
    window.history.pushState({}, "", "/en/hr/leave/review");
    renderWithIntl(<App />, { locale: "en", workspace: false });
    expect(screen.getByText("Starts tomorrow")).toBeInTheDocument();
    expect(screen.getByText("Starts in 35 days")).toBeInTheDocument();
    expect(screen.getByText("Started 7 days ago")).toBeInTheDocument();
    expect(screen.getByText("Starts today")).toBeInTheDocument();
    // Annual: granted 6, used 1, reserved 2 (this request + 1 other day).
    expect(
      screen.getAllByText("3 of 6 days left after approval")[0],
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(
        "Already excludes 1 days held by other pending requests",
      )[0],
    ).toBeInTheDocument();
    // Confirming a cancellation restores this request's day.
    expect(
      screen.getByText("4 of 6 days left after cancellation"),
    ).toBeInTheDocument();
    // Only people the reviewer may review are counted, and the copy says so;
    // the reviewer's own leave is stated apart.
    expect(
      screen.getByText(
        "3 people you review here are off on these dates (2 approved · 1 pending)",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("You have also asked to be off on these dates"),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(
        "No one else you review at this workplace is off on these dates",
      ).length,
    ).toBeGreaterThan(0);
  });

  it.each([
    ["en", "Leave type", "Sick leave", "Open complete record"],
    ["th", "ประเภทการลา", "ลาป่วย", "เปิดรายการฉบับเต็ม"],
  ] as const)(
    "Leave review type filter -> record -> native Back restores the %s filtered queue",
    async (locale, typeLabel, sickLabel, openLabel) => {
      window.history.pushState({}, "", `/${locale}/hr/leave/review?view=1#q`);
      renderWithIntl(<App />, { locale, workspace: false });
      expect(lastArgs(queueName)).not.toHaveProperty("type");
      chooseOption(typeLabel, sickLabel);
      await waitFor(() =>
        expect(lastArgs(queueName)).toMatchObject({ type: "SICK" }),
      );
      expect(
        Object.fromEntries(new URLSearchParams(window.location.search)),
      ).toEqual({ view: "1", type: "SICK" });
      expect(window.location.hash).toBe("#q");
      const listUrl = `${window.location.pathname}${window.location.search}`;
      act(() => {
        screen.getByRole("link", { name: openLabel }).click();
      });
      expect(window.location.pathname).toBe(`/${locale}/hr/leave/review/sick`);
      await nativeHistory("back");
      expect(`${window.location.pathname}${window.location.search}`).toBe(
        listUrl,
      );
      await waitFor(() =>
        expect(lastArgs(queueName)).toMatchObject({ type: "SICK" }),
      );
      await nativeHistory("forward");
      expect(window.location.pathname).toBe(`/${locale}/hr/leave/review/sick`);
    },
  );
});
