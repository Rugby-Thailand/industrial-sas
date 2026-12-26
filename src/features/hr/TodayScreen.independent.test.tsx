import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  clockIn: vi.fn(),
  clockOut: vi.fn(),
  identity: "org-a:actor-a:employee-a" as string | undefined,
  accessStatus: "READY" as "READY" | "LOADING" | "UNAVAILABLE" | "NONE",
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: mocks.accessStatus,
    identityKey: mocks.identity,
    permissions: ["hr.self.access"],
    sites: [],
    timezoneSupported: true,
  }),
  useHrCan: (code: string) => code === "hr.self.access",
}));
vi.mock("convex/react", () => ({
  useQuery: () => mocks.query(),
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref).endsWith(":clockIn") ? mocks.clockIn : mocks.clockOut,
}));
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () =>
    Object.assign((key: string) => key, { has: () => true }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: ComponentProps<"a">) => (
    <a href={typeof href === "string" ? href : "#"} {...props}>
      {children}
    </a>
  ),
  useRouter: () => ({ back: vi.fn(), replace: vi.fn() }),
}));
vi.mock("./HrShared", () => ({
  HrGate: ({ children }: { children: ReactNode }) =>
    mocks.accessStatus === "READY" ? children : null,
  HrQueryState: ({ children }: { children: () => ReactNode }) => children(),
  useHrBack: () => ({ backFallbackHref: null, backPending: false }),
  CorrectionBadge: () => null,
  Facts: () => null,
  PlanText: () => null,
  TimeText: () => null,
  WriteFeedback: ({
    state,
    onRetry,
  }: {
    state: { kind: string; recoveryUnavailable?: boolean };
    onRetry: () => void;
  }) => (
    <div>
      {state.kind}
      {state.kind === "UNCERTAIN" && !state.recoveryUnavailable ? (
        <button onClick={onRetry}>Retry original clock</button>
      ) : null}
    </div>
  ),
}));

import { HrTodayScreen } from "./TodayScreen";

const base = {
  timezone: "Asia/Bangkok",
  today: "2026-10-09",
  now: Date.UTC(2026, 9, 9, 2),
  businessDate: "2026-10-09",
  employee: {
    id: "employee-a",
    code: "EMP-A",
    displayName: "Employee A",
    status: "ACTIVE",
    site: { id: "site-a", code: "SITE-A", name: "Site A" },
  },
  plan: {
    kind: "SCHEDULED",
    startTime: "08:30",
    endTime: "17:30",
    breakMinutes: 60,
  },
  corrections: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.identity = "org-a:actor-a:employee-a";
  mocks.accessStatus = "READY";
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("retries clock-in after a lost response even when live data has already advanced to clock-out", async () => {
  let loseResponse: ((error: Error) => void) | undefined;
  const lost = new Promise<unknown>((_, reject) => {
    loseResponse = reject;
  });
  mocks.clockIn.mockReturnValueOnce(lost).mockResolvedValue({
    ok: true,
    value: {
      written: true,
      occurredAt: base.now,
      businessDate: base.today,
      kind: "CLOCK_IN",
    },
  });
  mocks.clockOut.mockResolvedValue({ ok: true, value: { written: false } });
  mocks.query.mockReturnValue({
    ok: true,
    value: { ...base, state: "NOT_CLOCKED_IN", nextAction: "CLOCK_IN" },
  });
  const view = render(<HrTodayScreen />);
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  await waitFor(() => expect(mocks.clockIn).toHaveBeenCalledTimes(1));
  const originalArgs = mocks.clockIn.mock.calls[0]?.[0];

  mocks.query.mockReturnValue({
    ok: true,
    value: {
      ...base,
      state: "CLOCKED_IN",
      nextAction: "CLOCK_OUT",
      clockInAt: base.now,
    },
  });
  view.rerender(<HrTodayScreen />);
  await act(async () => {
    loseResponse?.(new Error("Response lost after persistence"));
  });
  fireEvent.click(
    await screen.findByRole("button", { name: "Retry original clock" }),
  );
  await waitFor(() => expect(mocks.clockIn).toHaveBeenCalledTimes(2));
  expect(mocks.clockIn.mock.calls[1]?.[0]).toEqual(originalArgs);
  expect(mocks.clockOut).not.toHaveBeenCalled();
});

it("does not show the previous employee's delayed clock receipt after the linked employee changes", async () => {
  let confirm: ((value: unknown) => void) | undefined;
  mocks.clockIn.mockReturnValue(
    new Promise<unknown>((resolve) => {
      confirm = resolve;
    }),
  );
  mocks.query.mockReturnValue({
    ok: true,
    value: { ...base, state: "NOT_CLOCKED_IN", nextAction: "CLOCK_IN" },
  });
  const view = render(<HrTodayScreen />);
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  await waitFor(() => expect(mocks.clockIn).toHaveBeenCalledTimes(1));

  mocks.query.mockReturnValue({
    ok: true,
    value: {
      ...base,
      employee: {
        ...base.employee,
        id: "employee-b",
        displayName: "Employee B",
        code: "EMP-B",
      },
      state: "NOT_CLOCKED_IN",
      nextAction: "CLOCK_IN",
    },
  });
  view.rerender(<HrTodayScreen />);
  await act(async () => {
    confirm?.({
      ok: true,
      value: {
        written: true,
        occurredAt: base.now,
        businessDate: base.today,
        kind: "CLOCK_IN",
      },
    });
  });
  expect(screen.queryByTestId("hr-clock-saved")).not.toBeInTheDocument();
  expect(screen.getByTestId("hr-clock-action")).toBeEnabled();
});

it("clears an already-saved receipt when the linked employee changes", async () => {
  mocks.clockIn.mockResolvedValue({
    ok: true,
    value: {
      written: true,
      occurredAt: base.now,
      businessDate: base.today,
      kind: "CLOCK_IN",
    },
  });
  mocks.query.mockReturnValue({
    ok: true,
    value: { ...base, state: "NOT_CLOCKED_IN", nextAction: "CLOCK_IN" },
  });
  const view = render(<HrTodayScreen />);
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  await screen.findByTestId("hr-clock-saved");

  mocks.query.mockReturnValue({
    ok: true,
    value: {
      ...base,
      employee: {
        ...base.employee,
        id: "employee-b",
        displayName: "Employee B",
        code: "EMP-B",
      },
      state: "NOT_CLOCKED_IN",
      nextAction: "CLOCK_IN",
    },
  });
  view.rerender(<HrTodayScreen />);
  expect(screen.queryByTestId("hr-clock-saved")).not.toBeInTheDocument();
});

it("restores the original clock-in and exact date after navigation/remount despite live clock-out", async () => {
  mocks.clockIn
    .mockRejectedValueOnce(new Error("Lost reply"))
    .mockResolvedValue({
      ok: true,
      value: {
        written: true,
        occurredAt: base.now,
        businessDate: base.today,
        kind: "CLOCK_IN",
      },
    });
  mocks.query.mockReturnValue({
    ok: true,
    value: { ...base, state: "NOT_CLOCKED_IN", nextAction: "CLOCK_IN" },
  });
  const view = render(<HrTodayScreen />);
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  await screen.findByRole("button", { name: "Retry original clock" });
  const original = mocks.clockIn.mock.calls[0]?.[0];
  expect(original).toEqual({
    requestId: expect.any(String),
    expectedBusinessDate: base.businessDate,
  });
  expect(JSON.parse(sessionStorage.getItem("hr-clock-command:v1")!)).toEqual({
    schema: 1,
    scope: `${mocks.identity}|clock:employee-a`,
    employeeId: "employee-a",
    kind: "CLOCK_IN",
    requestId: original.requestId,
    expectedBusinessDate: base.businessDate,
  });
  view.unmount();
  mocks.query.mockReturnValue({
    ok: true,
    value: {
      ...base,
      businessDate: "2026-10-10",
      state: "CLOCKED_IN",
      nextAction: "CLOCK_OUT",
      clockInAt: base.now,
    },
  });
  render(<HrTodayScreen />);
  expect(screen.getByTestId("hr-clock-action")).toHaveTextContent("clockIn");
  expect(screen.queryByTestId("hr-clock-saved")).not.toBeInTheDocument();
  fireEvent.click(
    await screen.findByRole("button", { name: "Retry original clock" }),
  );
  await waitFor(() => expect(mocks.clockIn).toHaveBeenCalledTimes(2));
  expect(mocks.clockIn.mock.calls[1]?.[0]).toEqual(original);
  expect(mocks.clockOut).not.toHaveBeenCalled();
  await screen.findByText("recoveredEarlier");
  expect(screen.queryByTestId("hr-clock-saved")).not.toBeInTheDocument();
  expect(sessionStorage.getItem("hr-clock-command:v1")).toBeNull();
});
it("keeps the old date on an uncommitted remount retry and clears a definite day-changed refusal", async () => {
  mocks.clockIn
    .mockRejectedValueOnce(new Error("Lost reply"))
    .mockResolvedValue({
      ok: true,
      value: { written: false, error: { code: "HR_CLOCK_DAY_CHANGED" } },
    });
  mocks.query.mockReturnValue({
    ok: true,
    value: { ...base, state: "NOT_CLOCKED_IN", nextAction: "CLOCK_IN" },
  });
  const view = render(<HrTodayScreen />);
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  await screen.findByRole("button", { name: "Retry original clock" });
  const original = mocks.clockIn.mock.calls[0]?.[0];
  view.unmount();
  mocks.query.mockReturnValue({
    ok: true,
    value: {
      ...base,
      today: "2026-10-10",
      businessDate: "2026-10-10",
      state: "NOT_CLOCKED_IN",
      nextAction: "CLOCK_IN",
    },
  });
  render(<HrTodayScreen />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Retry original clock" }),
  );
  await waitFor(() => expect(screen.getByText("REFUSED")).toBeInTheDocument());
  expect(mocks.clockIn.mock.calls[1]?.[0]).toEqual(original);
  expect(sessionStorage.getItem("hr-clock-command:v1")).toBeNull();
  expect(screen.queryByTestId("hr-clock-saved")).not.toBeInTheDocument();
});
it.each(["actor", "organization", "employee"])(
  "clears an uncertain clock when the %s changes and cannot resurrect it on switching back",
  async (change) => {
    mocks.clockIn.mockRejectedValue(new Error("Lost reply"));
    mocks.query.mockReturnValue({
      ok: true,
      value: { ...base, state: "NOT_CLOCKED_IN", nextAction: "CLOCK_IN" },
    });
    const view = render(<HrTodayScreen />);
    fireEvent.click(screen.getByTestId("hr-clock-action"));
    await screen.findByRole("button", { name: "Retry original clock" });
    const identity = mocks.identity;
    mocks.identity =
      change === "actor"
        ? "org-a:actor-b:employee-a"
        : change === "organization"
          ? "org-b:actor-a:employee-a"
          : "org-a:actor-a:employee-b";
    if (change === "employee")
      mocks.query.mockReturnValue({
        ok: true,
        value: {
          ...base,
          employee: { ...base.employee, id: "employee-b" },
          state: "NOT_CLOCKED_IN",
          nextAction: "CLOCK_IN",
        },
      });
    view.rerender(<HrTodayScreen />);
    expect(
      screen.queryByRole("button", { name: "Retry original clock" }),
    ).not.toBeInTheDocument();
    expect(sessionStorage.getItem("hr-clock-command:v1")).toBeNull();
    mocks.identity = identity;
    mocks.query.mockReturnValue({
      ok: true,
      value: { ...base, state: "NOT_CLOCKED_IN", nextAction: "CLOCK_IN" },
    });
    view.rerender(<HrTodayScreen />);
    expect(
      screen.queryByRole("button", { name: "Retry original clock" }),
    ).not.toBeInTheDocument();
    expect(mocks.clockIn).toHaveBeenCalledTimes(1);
  },
);
it("retries exactly from tab memory when storage is unavailable, including a remount", async () => {
  mocks.clockIn
    .mockRejectedValueOnce(new Error("Lost reply"))
    .mockResolvedValue({
      ok: true,
      value: {
        written: true,
        occurredAt: base.now,
        businessDate: base.businessDate,
        kind: "CLOCK_IN",
      },
    });
  mocks.query.mockReturnValue({
    ok: true,
    value: { ...base, state: "NOT_CLOCKED_IN", nextAction: "CLOCK_IN" },
  });
  const view = render(<HrTodayScreen />);
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  await screen.findByRole("button", { name: "Retry original clock" });
  const original = mocks.clockIn.mock.calls[0]?.[0];
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("Blocked");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Blocked");
  });
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
    throw new Error("Blocked");
  });
  view.unmount();
  mocks.query.mockReturnValue({
    ok: true,
    value: {
      ...base,
      state: "CLOCKED_IN",
      nextAction: "CLOCK_OUT",
      clockInAt: base.now,
    },
  });
  render(<HrTodayScreen />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Retry original clock" }),
  );
  await screen.findByTestId("hr-clock-saved");
  expect(mocks.clockIn.mock.calls[1]?.[0]).toEqual(original);
  expect(mocks.clockOut).not.toHaveBeenCalled();
});
it("rejects a stored descriptor containing unrelated private fields", () => {
  // Deliberately invalid, wholly synthetic JSON: no employee query values or
  // mutable access mocks are written into this private-field rejection fixture.
  sessionStorage.setItem(
    "hr-clock-command:v1",
    '{"schema":1,"scope":"org-a:actor-a:employee-a|clock:employee-a","employeeId":"employee-a","kind":"CLOCK_IN","requestId":"request-123","expectedBusinessDate":"2026-10-09","salary":1000}',
  );
  mocks.query.mockReturnValue({
    ok: true,
    value: {
      ...base,
      state: "CLOCKED_IN",
      nextAction: "CLOCK_OUT",
      clockInAt: base.now,
    },
  });
  render(<HrTodayScreen />);
  expect(
    screen.queryByRole("button", { name: "Retry original clock" }),
  ).not.toBeInTheDocument();
  expect(screen.getByTestId("hr-clock-action")).toHaveTextContent("clockOut");
  expect(screen.getByTestId("hr-clock-action")).toBeDisabled();
  expect(mocks.clockIn).not.toHaveBeenCalled();
});

it("ignores a pre-#94 action-scoped clock entry without writing, then clocks with a fresh request ID", async () => {
  // Older tabs kept a bare request ID or a {version, requestId, payload}
  // record per action under the generic HR write prefix.
  const prefix = "hr-request:org-a:actor-a:employee-a|clock:";
  sessionStorage.setItem(
    `${prefix}CLOCK_IN:employee-a`,
    JSON.stringify("legacy_clock_in_request"),
  );
  sessionStorage.setItem(
    `${prefix}CLOCK_OUT:employee-a`,
    JSON.stringify({
      version: 1,
      requestId: "legacy_clock_out_request",
      payload: { action: "CLOCK_OUT", expectedBusinessDate: "2026-10-08" },
    }),
  );
  const snapshot = () =>
    Object.fromEntries(
      Array.from({ length: sessionStorage.length }, (_, index) => {
        const key = sessionStorage.key(index)!;
        return [key, sessionStorage.getItem(key)];
      }),
    );
  const before = snapshot();
  mocks.clockIn.mockResolvedValue({
    ok: true,
    value: {
      written: true,
      occurredAt: base.now,
      businessDate: base.businessDate,
      kind: "CLOCK_IN",
    },
  });
  mocks.query.mockReturnValue({
    ok: true,
    value: { ...base, state: "NOT_CLOCKED_IN", nextAction: "CLOCK_IN" },
  });
  render(<HrTodayScreen />);
  const button = screen.getByTestId("hr-clock-action");
  expect(button).toHaveTextContent("clockIn");
  expect(button).toBeEnabled();
  expect(
    screen.queryByRole("button", { name: "Retry original clock" }),
  ).not.toBeInTheDocument();
  expect(snapshot()).toEqual(before);
  expect(mocks.clockIn).not.toHaveBeenCalled();
  expect(mocks.clockOut).not.toHaveBeenCalled();

  fireEvent.click(button);
  await screen.findByTestId("hr-clock-saved");
  expect(mocks.clockIn).toHaveBeenCalledOnce();
  expect(mocks.clockIn.mock.calls[0]?.[0]).toEqual({
    requestId: expect.not.stringMatching(/^legacy_/),
    expectedBusinessDate: base.businessDate,
  });
  expect(mocks.clockOut).not.toHaveBeenCalled();
});

const recoveredIdentity = "org-a:actor-a:employee-a";
const recoveredArgs = {
  requestId: "clock-request-loading-001",
  expectedBusinessDate: "2026-10-09",
};
function storedLoadingClock() {
  const record = {
    schema: 1,
    scope: `${recoveredIdentity}|clock:employee-a`,
    employeeId: "employee-a",
    kind: "CLOCK_IN",
    ...recoveredArgs,
  };
  sessionStorage.setItem("hr-clock-command:v1", JSON.stringify(record));
  return record;
}
function loadingAccess() {
  mocks.accessStatus = "LOADING";
  mocks.identity = undefined;
}
function readyClockOut(employee = "employee-a") {
  mocks.accessStatus = "READY";
  mocks.identity = `org-a:actor-a:${employee}`;
  mocks.query.mockReturnValue({
    ok: true,
    value: {
      ...base,
      employee: { ...base.employee, id: employee },
      businessDate: "2026-10-10",
      state: "CLOCKED_IN",
      nextAction: "CLOCK_OUT",
      clockInAt: base.now,
    },
  });
}
function savedRecoveredClock() {
  return {
    ok: true,
    value: {
      written: true,
      occurredAt: base.now,
      businessDate: base.businessDate,
      kind: "CLOCK_IN",
    },
  };
}
it("preserves an uncertain clock during initial access loading and restores its exact action/date/id once ready", async () => {
  const record = storedLoadingClock();
  loadingAccess();
  const view = render(<HrTodayScreen />);
  expect(screen.queryByTestId("hr-clock-action")).not.toBeInTheDocument();
  expect(JSON.parse(sessionStorage.getItem("hr-clock-command:v1")!)).toEqual(
    record,
  );
  readyClockOut();
  mocks.clockIn.mockResolvedValueOnce(savedRecoveredClock());
  view.rerender(<HrTodayScreen />);
  expect(screen.getByTestId("hr-clock-action")).toHaveTextContent("clockIn");
  expect(screen.queryByTestId("hr-clock-saved")).not.toBeInTheDocument();
  fireEvent.click(
    await screen.findByRole("button", { name: "Retry original clock" }),
  );
  await screen.findByText("recoveredEarlier");
  expect(screen.queryByTestId("hr-clock-saved")).not.toBeInTheDocument();
  expect(mocks.clockIn).toHaveBeenCalledWith(recoveredArgs);
  expect(mocks.clockOut).not.toHaveBeenCalled();
  expect(sessionStorage.getItem("hr-clock-command:v1")).toBeNull();
});
it("retains an uncertain exact clock through a READY to LOADING access refresh and restores it after child remount", async () => {
  mocks.clockIn
    .mockRejectedValueOnce(new Error("Lost reply"))
    .mockResolvedValueOnce(savedRecoveredClock());
  mocks.query.mockReturnValue({
    ok: true,
    value: { ...base, state: "NOT_CLOCKED_IN", nextAction: "CLOCK_IN" },
  });
  const view = render(<HrTodayScreen />);
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  await screen.findByRole("button", { name: "Retry original clock" });
  const original = mocks.clockIn.mock.calls[0]?.[0];
  const persisted = sessionStorage.getItem("hr-clock-command:v1");
  loadingAccess();
  view.rerender(<HrTodayScreen />);
  expect(screen.queryByTestId("hr-clock-action")).not.toBeInTheDocument();
  expect(sessionStorage.getItem("hr-clock-command:v1")).toBe(persisted);
  readyClockOut();
  view.rerender(<HrTodayScreen />);
  expect(screen.getByTestId("hr-clock-action")).toHaveTextContent("clockIn");
  fireEvent.click(
    await screen.findByRole("button", { name: "Retry original clock" }),
  );
  await screen.findByText("recoveredEarlier");
  expect(screen.queryByTestId("hr-clock-saved")).not.toBeInTheDocument();
  expect(mocks.clockIn.mock.calls[1]?.[0]).toEqual(original);
  expect(mocks.clockOut).not.toHaveBeenCalled();
});
it.each(["UNAVAILABLE", "NONE"] as const)(
  "clears uncertain recovery after loading resolves to %s and cannot resume it when the same actor regains access",
  (status) => {
    const record = storedLoadingClock();
    loadingAccess();
    const view = render(<HrTodayScreen />);
    expect(JSON.parse(sessionStorage.getItem("hr-clock-command:v1")!)).toEqual(
      record,
    );
    mocks.accessStatus = status;
    view.rerender(<HrTodayScreen />);
    expect(sessionStorage.getItem("hr-clock-command:v1")).toBeNull();
    readyClockOut();
    view.rerender(<HrTodayScreen />);
    expect(
      screen.queryByRole("button", { name: "Retry original clock" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("hr-clock-action")).toHaveTextContent("clockOut");
    expect(mocks.clockIn).not.toHaveBeenCalled();
  },
);
it("clears an old employee clock only after loading resolves to a different linked employee", () => {
  const record = storedLoadingClock();
  loadingAccess();
  const view = render(<HrTodayScreen />);
  expect(JSON.parse(sessionStorage.getItem("hr-clock-command:v1")!)).toEqual(
    record,
  );
  readyClockOut("employee-b");
  view.rerender(<HrTodayScreen />);
  expect(sessionStorage.getItem("hr-clock-command:v1")).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Retry original clock" }),
  ).not.toBeInTheDocument();
  expect(screen.getByTestId("hr-clock-action")).toHaveTextContent("clockOut");
  readyClockOut();
  view.rerender(<HrTodayScreen />);
  expect(
    screen.queryByRole("button", { name: "Retry original clock" }),
  ).not.toBeInTheDocument();
  expect(mocks.clockIn).not.toHaveBeenCalled();
});

it("asks before a clock-out in the first minute and preserves the open day if dismissed", async () => {
  const clockInAt = Date.now() - 40000;
  mocks.query.mockReturnValue({
    ok: true,
    value: {
      ...base,
      now: Date.now(),
      clockInAt,
      state: "CLOCKED_IN",
      nextAction: "CLOCK_OUT",
    },
  });
  mocks.clockOut.mockResolvedValue({
    ok: true,
    value: {
      written: true,
      kind: "CLOCK_OUT",
      businessDate: base.today,
      occurredAt: Date.now(),
    },
  });
  render(<HrTodayScreen />);
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  const dialog = await screen.findByTestId("hr-clock-early");
  expect(dialog).toHaveTextContent("justIn");
  expect(mocks.clockOut).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "stay" }));
  await waitFor(() =>
    expect(screen.queryByTestId("hr-clock-early")).not.toBeInTheDocument(),
  );
  expect(mocks.clockOut).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId("hr-clock-action"));
  fireEvent.click(
    within(await screen.findByTestId("hr-clock-early")).getByRole("button", {
      name: "clockOut",
    }),
  );
  await waitFor(() => expect(mocks.clockOut).toHaveBeenCalledTimes(1));
});
