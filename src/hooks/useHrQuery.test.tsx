import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { makeFunctionReference } from "convex/server";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("convex/react", () => ({
  useQuery: (_query: unknown, args: unknown) =>
    args === "skip" ? undefined : transport.read(args),
}));

import { useHrQuery } from "./useHrQuery";

const query = makeFunctionReference<
  "query",
  { record: string; clockRefresh?: number },
  { status: string }
>("hr/example:read");

function Draft({ status }: { status: string }) {
  const [draft, setDraft] = useState("");
  return (
    <>
      <output>{status}</output>
      <input
        aria-label="Draft"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
    </>
  );
}
function Screen({
  record = "a",
  skip = false,
}: {
  record?: string;
  skip?: boolean;
}) {
  const value = useHrQuery(query, skip ? "skip" : { record });
  return value === undefined ? <p>Loading</p> : <Draft status={value.status} />;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-13T16:59:30.000Z"));
  transport.read.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("refreshes at midnight without a database write and preserves a dirty child during delayed responses", () => {
  const boundary = Date.parse("2026-10-13T17:00:00.000Z");
  let available = false;
  transport.read.mockImplementation(
    ({ clockRefresh }: { clockRefresh: number }) =>
      clockRefresh < boundary
        ? { status: "October 13" }
        : available
          ? { status: "October 14" }
          : undefined,
  );
  const view = render(<Screen />);
  fireEvent.change(screen.getByRole("textbox", { name: "Draft" }), {
    target: { value: "Unsubmitted correction" },
  });
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.getByText("October 13")).toBeInTheDocument();
  expect(screen.getByRole("textbox")).toHaveValue("Unsubmitted correction");
  available = true;
  view.rerender(<Screen />);
  expect(screen.getByText("October 14")).toBeInTheDocument();
  expect(screen.getByRole("textbox")).toHaveValue("Unsubmitted correction");
});

it("keeps the old subscription reactive while the replacement loads, including permission revocation", () => {
  let waiting = false;
  let frozen = 0;
  let revoked = false;
  transport.read.mockImplementation(
    ({ clockRefresh }: { clockRefresh: number }) => {
      // Initial mount may immediately refresh; accept every pre-boundary token.
      return !waiting || clockRefresh <= frozen
        ? { status: revoked ? "Denied" : "Allowed" }
        : undefined;
    },
  );
  const view = render(<Screen />);
  frozen = Math.max(
    ...transport.read.mock.calls.map(([args]) => args.clockRefresh),
  );
  waiting = true;
  act(() => vi.advanceTimersByTime(60_000));
  revoked = true;
  view.rerender(<Screen />);
  expect(screen.getByText("Denied")).toBeInTheDocument();
  expect(screen.queryByText("Allowed")).not.toBeInTheDocument();
});

it("does not show the previous record or authenticated result when arguments change or queries skip", () => {
  let settled = Infinity;
  transport.read.mockImplementation(
    ({ record, clockRefresh }: { record: string; clockRefresh: number }) =>
      record === "a" && clockRefresh <= settled
        ? { status: "Employee A" }
        : undefined,
  );
  const view = render(<Screen />);
  expect(screen.getByText("Employee A")).toBeInTheDocument();
  settled = Math.max(
    ...transport.read.mock.calls.map(([args]) => args.clockRefresh),
  );
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.getByText("Employee A")).toBeInTheDocument();
  view.rerender(<Screen record="b" />);
  expect(screen.getByText("Loading")).toBeInTheDocument();
  expect(screen.queryByText("Employee A")).not.toBeInTheDocument();
  view.rerender(<Screen skip />);
  expect(screen.getByText("Loading")).toBeInTheDocument();
});

it("pauses hidden-page refresh, resumes on focus/visibility, and releases the timer after the last consumer", () => {
  transport.read.mockReturnValue({ status: "Live" });
  const visibility = vi.spyOn(document, "visibilityState", "get");
  const view = render(
    <>
      <Screen />
      <Screen record="b" />
    </>,
  );
  expect(vi.getTimerCount()).toBe(1);
  transport.read.mockClear();
  visibility.mockReturnValue("hidden");
  act(() => vi.advanceTimersByTime(120_000));
  expect(transport.read).not.toHaveBeenCalled();
  visibility.mockReturnValue("visible");
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(transport.read).toHaveBeenCalled();
  transport.read.mockClear();
  act(() => window.dispatchEvent(new Event("focus")));
  expect(transport.read).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(30_000));
  act(() => window.dispatchEvent(new Event("focus")));
  expect(transport.read).toHaveBeenCalled();
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
  transport.read.mockClear();
  act(() => window.dispatchEvent(new Event("focus")));
  expect(transport.read).not.toHaveBeenCalled();
});

it("keeps subscriptions through foreground returns within the same minute", async () => {
  transport.read.mockReturnValue({ status: "Live" });
  render(<Screen />);
  transport.read.mockClear();
  await act(() => vi.advanceTimersByTime(20_000));
  await act(() => window.dispatchEvent(new Event("focus")));
  await act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(transport.read).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTime(10_000));
  await act(() => window.dispatchEvent(new Event("focus")));
  expect(transport.read).toHaveBeenCalledWith({
    record: "a",
    clockRefresh: Date.parse("2026-10-13T17:00:00.000Z"),
  });
});

it("clock-free consumers keep one subscription with unchanged arguments and allocate no refresh timer", () => {
  transport.read.mockReturnValue({ status: "Frozen" });
  function Frozen() {
    const value = useHrQuery(query, { record: "frozen" }, false);
    return <output>{value?.status}</output>;
  }
  render(<Frozen />);
  expect(screen.getByText("Frozen")).toBeInTheDocument();
  expect(transport.read).toHaveBeenCalledTimes(1);
  expect(transport.read).toHaveBeenCalledWith({ record: "frozen" });
  expect(vi.getTimerCount()).toBe(0);
  transport.read.mockClear();
  act(() => {
    vi.advanceTimersByTime(120_000);
    window.dispatchEvent(new Event("focus"));
  });
  expect(transport.read).not.toHaveBeenCalled();
});

it("re-reads only at the answer's refreshAt, including on return after a long absence", async () => {
  const first = Date.parse("2026-10-13T17:30:00.000Z");
  const next = Date.parse("2026-10-14T17:00:00.000Z");
  transport.read.mockImplementation(
    ({ clockRefresh }: { clockRefresh: number }) => ({
      ok: true,
      value: { status: "Day", refreshAt: clockRefresh < first ? first : next },
    }),
  );
  function Status() {
    const answer = useHrQuery(query, { record: "a" }) as unknown as
      { value: { status: string } } | undefined;
    return <output>{answer?.value.status}</output>;
  }
  const tokens = () =>
    new Set(
      transport.read.mock.calls.map(
        ([args]) => (args as { clockRefresh: number }).clockRefresh,
      ),
    );
  render(<Status />);
  expect(tokens().size).toBe(1);
  // Minute ticks and foreground returns before refreshAt keep the read.
  await act(async () => vi.advanceTimersByTime(25 * 60_000));
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(tokens().size).toBe(1);
  // Hidden across refreshAt: no read until the page is visible again.
  const visibility = vi.spyOn(document, "visibilityState", "get");
  visibility.mockReturnValue("hidden");
  await act(async () => vi.advanceTimersByTime(2 * 60 * 60_000));
  expect(tokens().size).toBe(1);
  visibility.mockReturnValue("visible");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(tokens().size).toBe(2);
  expect(Math.max(...tokens())).toBeGreaterThanOrEqual(first);
  // The new answer moves refreshAt to the next day: ticks re-read nothing.
  await act(async () => vi.advanceTimersByTime(30 * 60_000));
  expect(tokens().size).toBe(2);
});
