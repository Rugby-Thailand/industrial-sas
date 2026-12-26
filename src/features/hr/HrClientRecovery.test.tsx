import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { hrRefs } from "@/lib/convex/hrApi";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "@tests/fixtures/convex-tenant-world";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  queries: {} as Record<string, unknown>,
  today: "2026-10-12",
  clockIn: vi.fn(),
  clockOut: vi.fn(),
  markAll: vi.fn(),
  reconcile: vi.fn(),
}));

vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) =>
      args === "skip" ? undefined : state.queries[name(reference)],
    useMutation: (reference: Parameters<typeof name>[0]) => {
      switch (name(reference)) {
        case "hr/self:clockIn":
          return state.clockIn;
        case "hr/self:clockOut":
          return state.clockOut;
        case "hr/recovery:reconcileRequest":
          return state.reconcile;
        case "hr/notifications:markAll":
          return Object.assign(state.markAll, {
            withOptimisticUpdate: () => state.markAll,
          });
        case "hr/notifications:markOne":
          return Object.assign(vi.fn(), {
            withOptimisticUpdate: () => vi.fn(),
          });
        case "hr/attachments:beginUpload":
          return vi.fn();
        default:
          throw new Error(`Unexpected mutation: ${name(reference)}`);
      }
    },
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: ["hr.self.access"],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: state.today,
    identityKey: "org-fixture:user-fixture",
    sites: [],
  }),
  useHrCan: (code: string) => code === "hr.self.access",
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ back: vi.fn(), replace: vi.fn() }),
}));

import { HrNotificationsScreen } from "@/features/hr/NotificationsScreen";
import { HrTodayScreen } from "@/features/hr/TodayScreen";

const actor = { subject: "user_fixture_a", org_id: "org_fixture_a" };

async function fixture() {
  const world = await createConvexTenantWorld({
    "../convex/hr/self.ts": () => import("../../../convex/hr/self"),
    "../convex/hr/recovery.ts": () => import("../../../convex/hr/recovery"),
    "../convex/hr/notifications.ts": () =>
      import("../../../convex/hr/notifications"),
  });
  await seedConvexAuthorization(world, {
    roleA: "HR_EMPLOYEE",
    roleB: "HR_EMPLOYEE",
  });
  await world.t.run((ctx) =>
    ctx.db.insert("hrEmployees", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      userId: world.userA,
      code: "PROBE-EMPLOYEE",
      displayName: "Recovery probe employee",
      employmentStartDate: "2020-01-01",
      status: "ACTIVE",
      version: 1,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    }),
  );
  return world.t.withIdentity(actor);
}

beforeEach(() => {
  state.queries = {};
  state.today = "2026-10-12";
  vi.clearAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/en/hr/today");
  // Freeze the actual backend clock without changing asynchronous RTL timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-12T02:00:00Z"));
  // A workplace without rules of its own, as the backend answers for one.
  state.queries[getFunctionName(hrRefs.clockRequirements)] = {
    ok: true,
    value: {
      ok: true,
      placeRequired: false,
      selfie: "OFF",
      mobileOnly: false,
      places: [],
    },
  };
});
afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
});

it("a fresh clock-in after remount on the next day must record the new day", async () => {
  const backend = await fixture();
  state.queries[getFunctionName(hrRefs.today)] = await backend.query(
    hrRefs.today,
    {},
  );
  state.clockIn.mockImplementationOnce(async (args) => {
    await backend.mutation(hrRefs.clockIn, args);
    throw new Error("Clock-in committed; its response was lost");
  });
  const first = renderWithIntl(<HrTodayScreen />, { locale: "en" });
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  await screen.findByTestId("hr-write-uncertain");
  const oldId = state.clockIn.mock.calls[0]![0].requestId;
  first.unmount();

  // A later visit can clock out normally; it uses a different operation scope.
  vi.setSystemTime(new Date("2026-10-12T10:00:00Z"));
  const closed = await backend.mutation(hrRefs.clockOut, {
    requestId: "probe_close_previous_day",
  });
  expect(closed).toMatchObject({ ok: true, value: { written: true } });

  vi.setSystemTime(new Date("2026-10-13T02:00:00Z"));
  state.today = "2026-10-13";
  state.queries[getFunctionName(hrRefs.today)] = await backend.query(
    hrRefs.today,
    {},
  );
  expect(state.queries[getFunctionName(hrRefs.today)]).toMatchObject({
    ok: true,
    value: { businessDate: "2026-10-13", nextAction: "CLOCK_IN" },
  });
  state.clockIn.mockImplementation((args) =>
    backend.mutation(hrRefs.clockIn, args),
  );
  renderWithIntl(<HrTodayScreen />, { locale: "en" });
  expect(screen.getByTestId("hr-clock-action")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Try again safely" }));
  await waitFor(() => expect(state.clockIn).toHaveBeenCalledTimes(2));
  await screen.findByText(/Recovered the clock for/);
  expect(screen.queryByTestId("hr-clock-saved")).toBeNull();
  expect(screen.queryByText("Saved")).toBeNull();
  expect(state.clockIn.mock.calls[1]![0].requestId).toBe(oldId);
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  await waitFor(() => expect(state.clockIn).toHaveBeenCalledTimes(3));
  const answer = await state.clockIn.mock.results[2]!.value;
  await act(async () => {});
  const fresh = await backend.query(hrRefs.today, {});
  const receipt = screen.getByTestId("hr-clock-saved").textContent;
  expect(state.clockIn.mock.calls[2]![0].requestId).not.toBe(oldId);
  expect(receipt).toContain("Clocked in at");
  // The page is named after the day the receipt belongs to.
  expect(
    screen.getByRole("heading", { name: "Tue 13 Oct" }),
  ).toBeInTheDocument();
  expect(answer).toMatchObject({
    ok: true,
    value: { written: true, businessDate: "2026-10-13", replayed: false },
  });
  expect(fresh).toMatchObject({ ok: true, value: { state: "CLOCKED_IN" } });
});

it("a pending clock settling after a next-day remount is displayed as the earlier day's receipt", async () => {
  const backend = await fixture();
  state.queries[getFunctionName(hrRefs.today)] = await backend.query(
    hrRefs.today,
    {},
  );
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  state.clockIn.mockImplementationOnce(async (args) => {
    const outcome = await backend.mutation(hrRefs.clockIn, args);
    await hold;
    return outcome;
  });
  const first = renderWithIntl(<HrTodayScreen />, { locale: "en" });
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  await waitFor(() => expect(state.clockIn).toHaveBeenCalledOnce());
  // Wait until the backend write, rather than merely the mutation mock, finished.
  await waitFor(async () =>
    expect(await backend.query(hrRefs.today, {})).toMatchObject({
      ok: true,
      value: { state: "CLOCKED_IN" },
    }),
  );
  first.unmount();
  vi.setSystemTime(new Date("2026-10-12T10:00:00Z"));
  await backend.mutation(hrRefs.clockOut, {
    requestId: "pending_remount_close_day",
  });
  vi.setSystemTime(new Date("2026-10-13T02:00:00Z"));
  state.today = "2026-10-13";
  state.queries[getFunctionName(hrRefs.today)] = await backend.query(
    hrRefs.today,
    {},
  );
  renderWithIntl(<HrTodayScreen />, { locale: "en" });
  expect(screen.getByTestId("hr-clock-action")).toBeDisabled();
  await act(async () => release());
  await screen.findByText(/Recovered the clock for/);
  expect(screen.queryByTestId("hr-clock-saved")).toBeNull();
  expect(screen.queryByText("Saved")).toBeNull();
  expect(screen.getByTestId("hr-clock-action")).toBeEnabled();
  expect(state.clockIn).toHaveBeenCalledOnce();
});

it("an incomplete clock receipt stays uncertain until retry recovers the scoped recorded event", async () => {
  const backend = await fixture();
  state.queries[getFunctionName(hrRefs.today)] = await backend.query(
    hrRefs.today,
    {},
  );
  state.clockIn
    .mockImplementationOnce(async (args) => {
      const saved = await backend.mutation(hrRefs.clockIn, args);
      if (!saved.ok || saved.value.written !== true)
        throw new Error("Fixture clock refused");
      return {
        ok: true,
        value: { written: true, documentId: saved.value.documentId },
      };
    })
    .mockImplementation((args) => backend.mutation(hrRefs.clockIn, args));
  renderWithIntl(<HrTodayScreen />, { locale: "en" });
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  await screen.findByTestId("hr-write-uncertain");
  expect(screen.getByTestId("hr-clock-action")).toBeDisabled();
  expect(screen.queryByTestId("hr-clock-saved")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again safely" }));
  await screen.findByTestId("hr-clock-saved");
  expect(state.clockIn.mock.calls[1]![0]).toEqual(
    state.clockIn.mock.calls[0]![0],
  );
});

const LEGACY_KEY = "hr-request:org-fixture:user-fixture|notifications-mark-all";

/** The notifications page over the real backend, with one unread notice. */
async function notices() {
  const backend = await fixture();
  let made = 0;
  const arrive = () =>
    backend.run(async (ctx) => {
      const employee = (await ctx.db.query("hrEmployees").first())!;
      made += 1;
      await ctx.db.insert("hrNotifications", {
        orgId: employee.orgId,
        employeeId: employee._id,
        event: "LEAVE_DECIDED",
        title: `Notice ${made}`,
        eventKey: `notice-${made}`,
        unread: true,
        createdAt: made,
      });
    });
  const unread = async () => {
    const answer = await backend.query(hrRefs.notifications, { limit: 20 });
    if (!answer.ok || !answer.value.ok) throw new Error("Fixture not linked");
    return answer.value.unreadCount;
  };
  const show = async () => {
    state.queries[getFunctionName(hrRefs.notifications)] = await backend.query(
      hrRefs.notifications,
      { limit: 20 },
    );
    return renderWithIntl(<HrNotificationsScreen />, { locale: "en" });
  };
  state.reconcile.mockImplementation((args) =>
    backend.mutation(hrRefs.reconcileRequest, args),
  );
  state.markAll.mockImplementation((args) =>
    backend.mutation(hrRefs.markAllNotifications, args),
  );
  await arrive();
  return { backend, arrive, unread, show };
}
const markAll = () =>
  screen.getByRole("button", { name: "Mark up to 500 read" });

it("a committed command known by its number only is settled before a fresh one, and never sent again", async () => {
  const { backend, arrive, unread, show } = await notices();
  const requestId = "legacy_mark_all_request";
  await backend.mutation(hrRefs.markAllNotifications, { requestId });
  sessionStorage.setItem(LEGACY_KEY, JSON.stringify(requestId));
  await arrive();
  await show();
  expect(markAll()).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Check previous write" }));
  await screen.findByText("The previous write was saved");
  expect(state.markAll).not.toHaveBeenCalled();
  expect(await unread()).toBe(1);
  fireEvent.click(markAll());
  await screen.findByText("Saved");
  expect(state.markAll).toHaveBeenCalledOnce();
  expect(state.markAll.mock.calls[0]![0].requestId).not.toBe(requestId);
  expect(await unread()).toBe(0);
});

it.each([false, true])(
  "an expired committed receipt reports unknown after cleanup=%s and its command cannot run again",
  async (cleaned) => {
    const { backend, arrive, unread, show } = await notices();
    const requestId = "expired_mark_all_request";
    expect(
      await backend.mutation(hrRefs.markAllNotifications, { requestId }),
    ).toMatchObject({ ok: true, value: { written: true } });
    vi.setSystemTime(new Date("2026-11-12T02:00:00Z"));
    if (cleaned)
      await backend.run(async (ctx) => {
        for (const receipt of await ctx.db
          .query("idempotencyRecords")
          .collect())
          if (receipt.expiresAt <= Date.now()) await ctx.db.delete(receipt._id);
      });
    sessionStorage.setItem(LEGACY_KEY, JSON.stringify(requestId));
    await arrive();
    await show();
    fireEvent.click(
      screen.getByRole("button", { name: "Check previous write" }),
    );
    await screen.findByText(
      "Unable to confirm whether the previous write was saved",
    );
    expect(
      screen.queryByText("The previous write did not apply"),
    ).not.toBeInTheDocument();
    expect(
      await backend.mutation(hrRefs.markAllNotifications, { requestId }),
    ).toMatchObject({
      ok: true,
      value: { written: false, error: { code: "REQUEST_RETIRED" } },
    });
    expect(await unread()).toBe(1);
    expect(state.markAll).not.toHaveBeenCalled();
  },
);

it("an absent command is fenced before a fresh one, so a late original cannot apply", async () => {
  const { backend, arrive, unread, show } = await notices();
  const requestId = "legacy_queued_mark_all_request";
  sessionStorage.setItem(LEGACY_KEY, JSON.stringify(requestId));
  await show();
  fireEvent.click(screen.getByRole("button", { name: "Check previous write" }));
  await screen.findByText(
    "Unable to confirm whether the previous write was saved",
  );
  fireEvent.click(markAll());
  await screen.findByText("Saved");
  await arrive();
  expect(
    await backend.mutation(hrRefs.markAllNotifications, { requestId }),
  ).toMatchObject({
    ok: true,
    value: { written: false, error: { code: "REQUEST_RETIRED" } },
  });
  expect(await unread()).toBe(1);
});
