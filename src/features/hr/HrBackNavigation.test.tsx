import {
  fireEvent,
  screen,
  waitFor,
  act,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useSyncExternalStore } from "react";
import type { ComponentProps } from "react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  create: vi.fn(),
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) =>
      args === "skip" ? undefined : state.queries.get(name(reference)),
    useMutation: () => state.create,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: [
      "hr.admin.manage",
      "hr.period.close",
      "hr.team.review",
      "hr.self.access",
    ],
    timezoneSupported: true,
    timezone: "Asia/Bangkok",
    today: "2026-10-09",
    identityKey: "audit-org:audit-user",
    sites: [{ id: "w1", code: "HQ", name: "Head office" }],
  }),
  useHrCan: () => true,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => {
    const query = useSyncExternalStore(
      (listener) => {
        window.addEventListener("app-query-state", listener);
        window.addEventListener("popstate", listener);
        return () => {
          window.removeEventListener("app-query-state", listener);
          window.removeEventListener("popstate", listener);
        };
      },
      () => window.location.search,
    );
    return new URLSearchParams(query);
  },
}));
vi.mock("@/i18n/navigation", () => {
  function navigate(href: string, mode: "pushState" | "replaceState") {
    window.history[mode]({}, "", `/en${href}`);
    window.dispatchEvent(new Event("app-query-state"));
  }
  const router = {
    push: (href: string) => navigate(href, "pushState"),
    replace: (href: string) => navigate(href, "replaceState"),
    back: () => window.history.back(),
    forward: () => window.history.forward(),
  };
  return {
    Link: (props: ComponentProps<"a">) => <a {...props} />,
    useRouter: () => router,
  };
});
import { DraftGuardProvider } from "@/components/providers/DraftGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { trackAppHistory, appHistoryIndex } from "@/lib/browser/appHistory";
import { HrPeriodsScreen } from "@/features/hr/PeriodsScreen";
import { HrReviewScreen } from "@/features/hr/ReviewScreen";
import { HrRequestDetailScreen } from "@/features/hr/RequestsScreen";
import { HrPeriodDetailScreen } from "@/features/hr/PeriodDetailScreen";
import { HrDayScreen } from "@/features/hr/DayScreen";

let stopTracking: () => void;
const snapshot = () => ({
  url: window.location.pathname + window.location.search,
  index: appHistoryIndex(),
});
beforeEach(() => {
  window.sessionStorage.clear();
  state.queries.clear();
  state.create.mockReset();
  state.queries.set(getFunctionName(hrRefs.periodsPage), {
    ok: true,
    value: {
      ok: true,
      status: "ready",
      page: [],
      continueCursor: "",
      isDone: true,
    },
  });
  state.queries.set(getFunctionName(hrRefs.queuePage), {
    ok: true,
    value: {
      ok: true,
      status: "ready",
      continueCursor: "",
      isDone: true,
      page: [
        {
          items: [
            {
              businessDate: "2026-10-09",
              status: "EXCEPTION",
              certified: false,
              issue: "MISSING_END",
              disposition: null,
            },
          ],
          employeeId: "e7",
          employeeName: "Somsak",
          employeeCode: "EMP-007",
          siteCode: "HQ",
          businessDate: "2026-10-09",
          status: "EXCEPTION",
          certified: false,
          issue: "MISSING_END",
          disposition: null,
        },
      ],
    },
  });
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/today");
  stopTracking = trackAppHistory();
});
afterEach(() => stopTracking());
async function navigateBack(method: "header" | "native") {
  await act(async () => {
    const pop = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    if (method === "header")
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    else window.history.back();
    await pop;
  });
}
it.each(["header", "native"] as const)(
  "%s Back closes pristine Period creation before page departure",
  async (method) => {
    window.history.pushState({}, "", "/en/hr/periods");
    renderWithIntl(
      <DraftGuardProvider>
        <HrPeriodsScreen />
      </DraftGuardProvider>,
      { locale: "en", workspace: false },
    );
    fireEvent.click(screen.getByTestId("hr-period-new"));
    expect(screen.getByTestId("hr-period-create")).toBeInTheDocument();
    await navigateBack(method);
    expect(window.location.pathname).toBe("/en/hr/periods");
    expect(screen.queryByTestId("hr-period-create")).toBeNull();
  },
);
it("Review Back to list followed by header Back does not reopen closed detail", async () => {
  window.history.pushState({}, "", "/en/hr/review?tab=OPEN");
  renderWithIntl(
    <DraftGuardProvider>
      <HrReviewScreen />
    </DraftGuardProvider>,
    { locale: "en", workspace: false },
  );
  const trace = [snapshot()];
  fireEvent.click(screen.getByRole("button", { name: /Somsak/ }));
  trace.push(snapshot());
  expect(new URLSearchParams(window.location.search).get("employee")).toBe(
    "e7",
  );
  fireEvent.click(screen.getByRole("button", { name: "Back to the list" }));
  trace.push(snapshot());
  await waitFor(() =>
    expect(
      new URLSearchParams(window.location.search).get("employee"),
    ).toBeNull(),
  );
  await navigateBack("header");
  trace.push(snapshot());
  expect(window.location.pathname).toBe("/en/hr/today");
});
it.each(["header", "native"] as const)(
  "discarding a live-invalidated review return draft consumes the detail before the next %s Back restores the real locale query and hash",
  async (method) => {
    const origin = "/th/hr/today?mode=queue#shift";
    window.history.replaceState({ appNavigationIndex: 0 }, "", origin);
    window.history.pushState({}, "", "/en/hr/review?tab=OPEN#list");
    const at = (time: string) => Date.parse(`2026-10-09T${time}+07:00`);
    const detail = {
      employeeId: "e7",
      businessDate: "2026-10-09",
      revision: 1,
      plan: { kind: "NONWORKING", reason: "UNSCHEDULED" },
      status: "EXCEPTION",
      disposition: null,
      originalStartAt: at("08:30:00"),
      workedMinutes: 0,
      outsideShiftMinutes: 0,
      locked: false,
      events: [],
      pendingCorrectionId: "c7",
      corrections: [
        {
          id: "c7",
          version: 1,
          status: "PENDING",
          stale: false,
          proposedStartAt: at("08:30:00"),
          proposedEndAt: at("17:30:00"),
          reason: "Forgot clock-out",
          submittedAt: at("18:00:00"),
          history: [],
        },
      ],
    };
    const result = (day: unknown) => ({
      ok: true,
      value: {
        ok: true,
        timezone: "Asia/Bangkok",
        today: "2026-10-09",
        employee: {
          id: "e7",
          code: "EMP-007",
          displayName: "Somsak",
          linked: true,
        },
        detail: day,
      },
    });
    state.queries.set(getFunctionName(hrRefs.reviewDayDetail), result(detail));
    const page = () => (
      <DraftGuardProvider>
        <HrReviewScreen />
      </DraftGuardProvider>
    );
    const view = renderWithIntl(page(), {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    fireEvent.click(screen.getByRole("button", { name: /Somsak/ }));
    fireEvent.click(screen.getByTestId("hr-return"));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Reason for returning" }),
      {
        target: { value: "Retain this return reason" },
      },
    );
    const index = appHistoryIndex();
    state.queries.set(
      getFunctionName(hrRefs.reviewDayDetail),
      result({
        ...detail,
        revision: 2,
        status: "READY",
        pendingCorrectionId: undefined,
        corrections: [],
        certification: {
          current: true,
          disposition: "WORKED",
          startAt: at("08:30:00"),
          endAt: at("17:30:00"),
          reason: "Other review",
          decidedAt: at("18:30:00"),
          decidedByName: "Other reviewer",
        },
      }),
    );
    view.rerender(page());
    expect(
      screen.getByRole("textbox", { name: "Reason for returning" }),
    ).toHaveValue("Retain this return reason");
    expect(screen.getByTestId("hr-return-confirm")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(screen.queryByTestId("hr-return-confirm")).toBeNull();
    expect(
      screen.queryByRole("textbox", { name: "Reason for returning" }),
    ).toBeNull();
    expect(appHistoryIndex()).toBe(index);
    fireEvent.click(screen.getByRole("button", { name: "Back to the list" }));
    await waitFor(() =>
      expect(
        new URLSearchParams(window.location.search).get("employee"),
      ).toBeNull(),
    );
    await navigateBack(method);
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe(origin);
    expect(screen.queryByTestId("hr-return-confirm")).toBeNull();
  },
);
it("direct request detail header Back uses Requests parent", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/hr/requests/request-a?focus=decision",
  );
  renderWithIntl(<HrRequestDetailScreen requestId="request-a" />, {
    locale: "en",
    workspace: false,
  });
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(window.location.pathname).toBe("/en/hr/requests");
});
it.each(["header", "native"] as const)(
  "%s Back collapses Period close confirmation before page departure",
  async (method) => {
    state.queries.set(getFunctionName(hrRefs.periodPreview), {
      ok: true,
      value: {
        ok: true,
        period: {
          id: "p1",
          siteCode: "HQ",
          siteName: "Head office",
          startDate: "2026-09-01",
          endDate: "2026-09-30",
          status: "DRAFT",
          draftVersion: 1,
          latestClosedVersion: 0,
          timezone: "Asia/Bangkok",
        },
        versions: [],
        versionsComplete: true,
        view: {
          kind: "DRAFT",
          fingerprint: "audit",
          blocker: null,
          rows: [],
          totals: {
            workedMinutes: 0,
            exceptions: 0,
            unfinished: 0,
            employees: 0,
            days: 0,
            absentDays: 0,
            leaveDays: 0,
          },
        },
      },
    });
    window.history.pushState({}, "", "/en/hr/periods/p1");
    renderWithIntl(
      <DraftGuardProvider>
        <HrPeriodDetailScreen periodId="p1" />
      </DraftGuardProvider>,
      { locale: "en", workspace: false },
    );
    fireEvent.click(screen.getByTestId("hr-period-close"));
    expect(screen.getByTestId("hr-period-close-confirm")).toBeInTheDocument();
    await navigateBack(method);
    expect(window.location.pathname).toBe("/en/hr/periods/p1");
    expect(screen.queryByTestId("hr-period-close-confirm")).toBeNull();
  },
);
it.each(["header", "native"] as const)(
  "%s Back collapses a large-period close confirmation before page departure",
  async (method) => {
    state.queries.set(getFunctionName(hrRefs.periodPreview), {
      ok: true,
      value: {
        ok: true,
        period: {
          id: "p2",
          siteCode: "HQ",
          siteName: "Head office",
          startDate: "2026-09-01",
          endDate: "2026-09-30",
          status: "DRAFT",
          draftVersion: 1,
          latestClosedVersion: 0,
          timezone: "Asia/Bangkok",
        },
        versions: [],
        versionsComplete: true,
        // A roster beyond the complete preview: reviewed and closed in pages.
        view: { kind: "PAGED", blocker: null },
      },
    });
    state.queries.set(getFunctionName(hrRefs.periodDraftEmployeesPage), {
      ok: true,
      value: {
        ok: true,
        status: "ready",
        page: [],
        isDone: true,
        continueCursor: "",
        scanned: 0,
      },
    });
    window.history.pushState({}, "", "/en/hr/periods/p2");
    renderWithIntl(
      <DraftGuardProvider>
        <HrPeriodDetailScreen periodId="p2" />
      </DraftGuardProvider>,
      { locale: "en", workspace: false },
    );
    fireEvent.click(screen.getByTestId("hr-period-close"));
    expect(screen.getByTestId("hr-period-close-confirm")).toBeInTheDocument();
    await navigateBack(method);
    expect(window.location.pathname).toBe("/en/hr/periods/p2");
    expect(screen.queryByTestId("hr-period-close-confirm")).toBeNull();
  },
);
it("direct Period detail header Back uses Periods parent", () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/hr/periods/p1?version=3",
  );
  renderWithIntl(<HrPeriodDetailScreen periodId="p1" />, {
    locale: "en",
    workspace: false,
  });
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(window.location.pathname).toBe("/en/hr/periods");
});
it("direct Day detail header Back uses time parent", () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/hr/time/2026-10-09?focus=correction",
  );
  renderWithIntl(<HrDayScreen businessDate="2026-10-09" />, {
    locale: "en",
    workspace: false,
  });
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(window.location.pathname).toBe("/en/hr/time");
});

it("successful Period creation consumes its owned form before returning to the originating list", async () => {
  window.history.pushState({}, "", "/en/hr/periods?kept=yes#list");
  let finish!: (result: unknown) => void;
  state.create.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  renderWithIntl(
    <DraftGuardProvider>
      <HrPeriodsScreen />
    </DraftGuardProvider>,
    { locale: "en", workspace: false },
  );
  fireEvent.click(screen.getByTestId("hr-period-new"));
  fireEvent.change(screen.getByLabelText("From"), {
    target: { value: "2026-02-02" },
  });
  fireEvent.click(screen.getByTestId("hr-period-create"));
  await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await act(async () =>
    finish({ ok: true, value: { written: true, documentId: "period-new" } }),
  );
  await waitFor(() =>
    expect(window.location.pathname).toBe("/en/hr/periods/period-new"),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/hr/periods?kept=yes#list"),
  );
});

it("dirty Period Cancel consumes its guard and creation entries before the next native Back restores the actual caller", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/th/hr/time?q=kept#origin",
  );
  window.history.pushState({}, "", "/en/hr/periods?kept=yes#list");
  renderWithIntl(
    <DraftGuardProvider>
      <HrPeriodsScreen />
    </DraftGuardProvider>,
    { locale: "en", workspace: false },
  );
  fireEvent.click(screen.getByTestId("hr-period-new"));
  fireEvent.change(screen.getByLabelText("From"), {
    target: { value: "2026-02-02" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(screen.queryByTestId("hr-period-create")).toBeNull(),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(
    window.location.pathname + window.location.search + window.location.hash,
  ).toBe("/en/hr/periods?kept=yes#list");
  await act(async () => {
    window.history.back();
  });
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/th/hr/time?q=kept#origin"),
  );
});

it("locale replacement retains Review selection ownership so Back to list and next native Back restore the actual caller", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/th/finished-goods?q=kept#origin",
  );
  window.history.pushState({}, "", "/en/hr/review?tab=OPEN&site=w1#queue");
  renderWithIntl(
    <DraftGuardProvider>
      <HrReviewScreen />
    </DraftGuardProvider>,
    { locale: "en", workspace: false },
  );
  fireEvent.click(screen.getByRole("button", { name: /Somsak/ }));
  expect(new URLSearchParams(window.location.search).get("employee")).toBe(
    "e7",
  );
  // Next locale replacement preserves this entry's depth but omits custom metadata.
  act(() => {
    window.history.replaceState(
      { __NA: true },
      "",
      `/th/hr/review${window.location.search}${window.location.hash}`,
    );
  });
  fireEvent.click(screen.getByRole("button", { name: "Back to the list" }));
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/hr/review?tab=OPEN&site=w1#queue"),
  );
  await act(async () => {
    window.history.back();
  });
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/th/finished-goods?q=kept#origin"),
  );
});

it.each([
  "https://external.example/hr/review",
  "//external.example/hr/review",
  "/en/hr/employees",
])(
  "Review locale replacement rejects unsafe selection provenance %s",
  async (pathname) => {
    window.history.pushState({}, "", "/en/hr/review?tab=OPEN&site=w1#queue");
    renderWithIntl(
      <DraftGuardProvider>
        <HrReviewScreen />
      </DraftGuardProvider>,
      { locale: "en", workspace: false },
    );
    fireEvent.click(screen.getByRole("button", { name: /Somsak/ }));
    act(() => {
      window.history.replaceState(
        {
          ...window.history.state,
          hrReviewSelectionOrigin: { pathname, index: appHistoryIndex() },
        },
        "",
        window.location.href,
      );
      window.history.replaceState(
        { __NA: true },
        "",
        `/th/hr/review${window.location.search}${window.location.hash}`,
      );
    });
    expect(window.history.state.hrReviewSelectionOrigin).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Back to the list" }));
    await waitFor(() =>
      expect(
        new URLSearchParams(window.location.search).get("employee"),
      ).toBeNull(),
    );
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/th/hr/review?tab=OPEN&site=w1#queue");
  },
);
describe("certify write receipt (UX-176)", () => {
  const at = (time: string) => Date.parse(`2026-10-09T${time}+07:00`);
  const copy = {
    en: {
      saving: "Saving…",
      uncertain: "We could not confirm whether this was saved",
      retry: "Try again safely",
      stale: "This record changed. Check the latest version",
      keep: "Keep editing",
      certified: "Certified",
    },
    th: {
      saving: "กำลังบันทึก…",
      uncertain: "ยังไม่ทราบว่าบันทึกสำเร็จหรือไม่",
      retry: "ลองส่งอีกครั้ง",
      stale: "รายการนี้เปลี่ยนไปแล้ว กรุณาตรวจข้อมูลล่าสุดอีกครั้ง",
      keep: "แก้ไขต่อ",
      certified: "รับรองแล้ว",
    },
  };
  // `useHrWrite` owners outlive a test; each test decides its own correction.
  function open(locale: "en" | "th", id: string) {
    state.queries.set(getFunctionName(hrRefs.reviewDayDetail), {
      ok: true,
      value: {
        ok: true,
        timezone: "Asia/Bangkok",
        today: "2026-10-09",
        employee: {
          id: "e7",
          code: "EMP-007",
          displayName: "Somsak",
          linked: true,
        },
        detail: {
          employeeId: "e7",
          businessDate: "2026-10-09",
          revision: 1,
          plan: { kind: "NONWORKING", reason: "UNSCHEDULED" },
          status: "EXCEPTION",
          disposition: null,
          originalStartAt: at("08:30:00"),
          workedMinutes: 0,
          outsideShiftMinutes: 0,
          locked: false,
          events: [],
          pendingCorrectionId: id,
          corrections: [
            {
              id,
              version: 1,
              status: "PENDING",
              stale: false,
              proposedStartAt: at("08:30:00"),
              proposedEndAt: at("17:30:00"),
              reason: "Forgot clock-out",
              submittedAt: at("18:00:00"),
              history: [],
            },
          ],
        },
      },
    });
    window.history.pushState({}, "", `/${locale}/hr/review?tab=OPEN#list`);
    const page = () => (
      <DraftGuardProvider>
        <HrReviewScreen />
      </DraftGuardProvider>
    );
    const view = renderWithIntl(page(), {
      locale,
      workspace: false,
      preserveProviders: true,
    });
    fireEvent.click(screen.getByRole("button", { name: /Somsak/ }));
    return { rerender: () => view.rerender(page()) };
  }
  const location = () =>
    window.location.pathname + window.location.search + window.location.hash;
  async function nativeBack() {
    await act(async () => {
      window.history.back();
      await new Promise((resolve) => setTimeout(resolve, 35));
    });
  }

  it.each(["en", "th"] as const)(
    "%s: native Back during a pending Certify keeps the detail, a lost response keeps the exact retry, and a stale retry is refused",
    async (locale) => {
      const text = copy[locale];
      let lose!: (error: Error) => void;
      state.create
        .mockReturnValueOnce(
          new Promise((_resolve, reject) => {
            lose = reject;
          }),
        )
        .mockResolvedValueOnce({
          ok: true,
          requestId: "m",
          value: { written: false, error: { code: "DECISION_STALE" } },
        });
      open(locale, `c-receipt-${locale}`);
      const detail = location();
      fireEvent.click(screen.getByTestId("hr-certify"));
      await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
      expect(
        screen.getByText(text.saving).closest("[role=status]"),
      ).toBeVisible();
      await nativeBack();
      expect(
        await screen.findByTestId("navigation-guard-pending"),
      ).toBeVisible();
      expect(location()).toBe(detail);
      fireEvent.click(screen.getByRole("button", { name: text.keep }));
      // The response is lost: the same command stays with the caller.
      await act(async () => lose(new Error("Lost response")));
      const uncertain = await screen.findByTestId("hr-write-uncertain");
      expect(within(uncertain).getByRole("alert")).toHaveTextContent(
        text.uncertain,
      );
      const retry = within(uncertain).getByRole("button", {
        name: text.retry,
      });
      retry.focus();
      fireEvent.click(retry);
      await waitFor(() => expect(state.create).toHaveBeenCalledTimes(2));
      expect(state.create.mock.calls[1]?.[0]).toEqual(
        state.create.mock.calls[0]?.[0],
      );
      const refused = await screen.findByTestId("hr-write-refused");
      expect(refused).toHaveTextContent(text.stale);
      expect(refused).toHaveAttribute("role", "alert");
      // The retry unmounted; focus stays in the receipt instead of the body.
      expect(refused.parentElement).toHaveFocus();
      expect(screen.queryByTestId("hr-review-receipt")).toBeNull();
      expect(location()).toBe(detail);
    },
  );

  it.each(["en", "th"] as const)(
    "%s: an exact retry that succeeds hands focus to the decision receipt, which keeps it when the live day turns over",
    async (locale) => {
      const text = copy[locale];
      const id = `c-retry-saved-${locale}`;
      state.create
        .mockRejectedValueOnce(new Error("Lost response"))
        .mockResolvedValueOnce({
          ok: true,
          requestId: "m",
          value: { written: true, documentId: id, replayed: true },
        });
      const view = open(locale, id);
      fireEvent.click(screen.getByTestId("hr-certify"));
      const uncertain = await screen.findByTestId("hr-write-uncertain");
      const retry = within(uncertain).getByRole("button", {
        name: text.retry,
      });
      retry.focus();
      fireEvent.click(retry);
      const receipt = await screen.findByTestId("hr-review-receipt");
      expect(state.create.mock.calls[1]?.[0]).toEqual(
        state.create.mock.calls[0]?.[0],
      );
      expect(receipt).toHaveTextContent(text.certified);
      expect(screen.queryByTestId("hr-write-uncertain")).toBeNull();
      await waitFor(() => expect(receipt.parentElement).toHaveFocus());
      // The reactive query turns over to the certified day: the decision
      // form leaves, and the receipt keeps both its place and focus.
      const certified = state.queries.get(
        getFunctionName(hrRefs.reviewDayDetail),
      ) as { value: { detail: Record<string, unknown> } };
      state.queries.set(getFunctionName(hrRefs.reviewDayDetail), {
        ...certified,
        value: {
          ...certified.value,
          detail: {
            ...certified.value.detail,
            revision: 2,
            status: "READY",
            pendingCorrectionId: undefined,
            corrections: [],
            certification: {
              current: true,
              disposition: "WORKED",
              startAt: at("08:30:00"),
              endAt: at("17:30:00"),
              reason: "Forgot clock-out",
              decidedAt: at("18:30:00"),
              decidedByName: "Reviewer",
            },
          },
        },
      });
      act(() => view.rerender());
      expect(screen.queryByTestId("hr-certify")).toBeNull();
      expect(screen.getByTestId("hr-review-receipt")).toBe(receipt);
      expect(receipt.parentElement).toHaveFocus();
    },
  );

  it("a successful Certify keeps the caller's decision receipt and releases the next native Back", async () => {
    state.create.mockResolvedValueOnce({
      ok: true,
      requestId: "m",
      value: { written: true, documentId: "c-receipt-saved", replayed: false },
    });
    open("en", "c-receipt-saved");
    fireEvent.click(screen.getByTestId("hr-certify"));
    expect(await screen.findByTestId("hr-review-receipt")).toHaveTextContent(
      copy.en.certified,
    );
    // The shared receipt hides its own success: the caller's receipt owns it.
    expect(screen.queryByText("Saved")).toBeNull();
    await nativeBack();
    expect(screen.queryByTestId("navigation-guard-pending")).toBeNull();
    expect(new URLSearchParams(window.location.search).get("employee")).toBe(
      null,
    );
  });
});
