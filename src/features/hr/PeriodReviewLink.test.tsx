import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import {
  useSyncExternalStore,
  type ComponentProps,
  type MouseEvent,
} from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

/**
 * UX-138: a blocked period opens Review on exactly its site and days; once
 * the last open day is resolved, native Back returns to the period with the
 * blocker cleared.
 */
const ZONE = "Asia/Bangkok";
const state = vi.hoisted(() => ({
  blocked: true,
  queries: vi.fn(),
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) =>
      args === "skip" ? undefined : state.queries(name(reference), args),
    useMutation: getTestMutation,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: [
      "hr.self.access",
      "hr.team.review",
      "hr.period.close",
      "hr.period.export",
    ],
    timezone: ZONE,
    timezoneSupported: true,
    today: "2026-10-09",
    sites: [{ id: "site-1", code: "HQ", name: "Head office" }],
    identityKey: "period-link:reviewer",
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
    usePathname: () => window.location.pathname.replace(/^\/[a-z]{2}/, ""),
  };
});

import { DraftGuardProvider } from "@/components/providers/DraftGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { HrPeriodDetailScreen } from "./PeriodDetailScreen";
import { HrReviewScreen } from "./ReviewScreen";

const envelope = (value: unknown) => ({ ok: true, requestId: "q", value });
const row = (employeeId: string, businessDate: string, status: string) => ({
  employeeId,
  employeeCode: `EMP-${employeeId}`,
  employeeName: `Employee ${employeeId}`,
  businessDate,
  status,
  issue: status === "EXCEPTION" ? "MISSING_RECORD" : undefined,
  disposition: status === "READY" ? "WORKED" : null,
  workedMinutes: status === "READY" ? 480 : 0,
  outsideShiftMinutes: 0,
});
const preview = () => {
  const rows = [
    row("A", "2026-09-02", "READY"),
    row("B", "2026-09-03", state.blocked ? "EXCEPTION" : "READY"),
  ];
  return {
    ok: true,
    period: {
      id: "p1",
      warehouseId: "site-1",
      siteCode: "HQ",
      siteName: "Head office",
      startDate: "2026-09-01",
      endDate: "2026-09-07",
      status: "DRAFT",
      draftVersion: 1,
      latestClosedVersion: 0,
      timezone: ZONE,
    },
    versions: [],
    versionsComplete: true,
    view: {
      kind: "DRAFT",
      blocker: state.blocked ? "PERIOD_NOT_READY" : null,
      fingerprint: "fp",
      totals: {
        employees: 2,
        days: 2,
        ready: state.blocked ? 1 : 2,
        exceptions: state.blocked ? 1 : 0,
        unfinished: 0,
        workedMinutes: 480,
        absentDays: 0,
        leaveDays: 0,
      },
      rows,
    },
  };
};
const previewName = getFunctionName(hrRefs.periodPreview);
const queueName = getFunctionName(hrRefs.queuePage);

function App() {
  const path = useSyncExternalStore(subscribe, () => window.location.pathname);
  return (
    <DraftGuardProvider>
      {/\/hr\/review$/.test(path) ? (
        <main key="review">
          <HrReviewScreen />
        </main>
      ) : (
        <main key="period">
          <HrPeriodDetailScreen periodId="p1" />
        </main>
      )}
    </DraftGuardProvider>
  );
}

beforeEach(() => {
  state.blocked = true;
  state.queries.mockReset();
  state.queries.mockImplementation((name: string) => {
    if (name === previewName) return envelope(preview());
    if (name === queueName)
      return envelope({
        ok: true,
        status: "ready",
        tab: "OPEN",
        today: "2026-10-09",
        page: state.blocked
          ? [
              {
                employeeId: "B",
                employeeCode: "EMP-B",
                employeeName: "Employee B",
                siteCode: "HQ",
                items: [
                  {
                    businessDate: "2026-09-03",
                    status: "EXCEPTION",
                    issue: "MISSING_RECORD",
                    disposition: null,
                    revision: 0,
                    certified: false,
                  },
                ],
              },
            ]
          : [],
        isDone: true,
        continueCursor: "",
        scanned: 1,
      });
    return undefined;
  });
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/en/hr/periods/p1");
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/en/hr/today");
});

it("Period exceptions CTA -> filtered Review -> native Back returns to the period with the blocker cleared", async () => {
  renderWithIntl(<App />, { locale: "en", workspace: false });
  const cta = screen.getByTestId("hr-period-review");
  expect(cta).toHaveTextContent("Resolve 1 open day");
  act(() => cta.click());
  expect(window.location.pathname).toBe("/en/hr/review");
  // The queue reads exactly the period's site, days and open tab.
  await waitFor(() =>
    expect(
      state.queries.mock.calls
        .filter(([name]) => name === queueName)
        .at(-1)?.[1],
    ).toMatchObject({
      warehouseId: "site-1",
      from: "2026-09-01",
      to: "2026-09-07",
      tab: "OPEN",
    }),
  );
  expect(screen.getByText("Employee B")).toBeInTheDocument();
  // The reviewer resolves the last open day elsewhere; the data is live.
  state.blocked = false;
  await act(async () => {
    const pop = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    window.history.back();
    await pop;
  });
  expect(window.location.pathname).toBe("/en/hr/periods/p1");
  expect(screen.queryByTestId("hr-period-blocker")).not.toBeInTheDocument();
  expect(screen.getByTestId("hr-period-close")).toBeInTheDocument();
});
