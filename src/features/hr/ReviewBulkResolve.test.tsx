import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useSyncExternalStore, type ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

/**
 * UX-031: missing-record days of the Open queue can be ticked and certified
 * absent or non-working together with one reason. The review Dialog lists
 * exactly the affected days, owns its Back entry and reason draft, and a
 * certified batch consumes it before the next Back restores the origin.
 */
const state = vi.hoisted(() => ({ queries: new Map<string, unknown>() }));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) =>
      args === "skip" ? undefined : state.queries.get(name(reference)),
    useMutation: getTestMutation,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: ["hr.team.review", "hr.self.access"],
    timezoneSupported: true,
    timezone: "Asia/Bangkok",
    today: "2026-10-09",
    identityKey: "bulk-org:reviewer",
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
  return {
    Link: (props: ComponentProps<"a">) => <a {...props} />,
    useRouter: () => ({
      push: (href: string) => navigate(href, "pushState"),
      replace: (href: string) => navigate(href, "replaceState"),
      back: () => window.history.back(),
      forward: () => window.history.forward(),
    }),
  };
});
import { DraftGuardProvider } from "@/components/providers/DraftGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { hrRefs } from "@/lib/convex/hrApi";
import { HrReviewScreen } from "./ReviewScreen";

const ORIGIN = "/th/hr/today?mode=queue#shift";
const item = (businessDate: string, issue: string, revision = 0) => ({
  businessDate,
  status: "EXCEPTION",
  issue,
  disposition: null,
  revision,
  certified: false,
});
let stopTracking: () => void;
const dispose = vi.fn();
beforeEach(() => {
  window.sessionStorage.clear();
  state.queries.clear();
  dispose.mockReset();
  registerTestMutation(hrRefs.disposeDays, dispose);
  state.queries.set(getFunctionName(hrRefs.queuePage), {
    ok: true,
    value: {
      ok: true,
      status: "ready",
      tab: "OPEN",
      today: "2026-10-09",
      continueCursor: "",
      isDone: true,
      page: [
        {
          employeeId: "e1",
          employeeName: "Somchai",
          employeeCode: "EMP-001",
          siteCode: "HQ",
          items: [
            item("2026-10-08", "MISSING_RECORD", 2),
            item("2026-10-07", "MISSING_END", 1),
          ],
        },
        {
          employeeId: "e2",
          employeeName: "Malee",
          employeeCode: "EMP-002",
          siteCode: "HQ",
          items: [item("2026-10-06", "MISSING_RECORD")],
        },
      ],
    },
  });
  window.history.replaceState({ appNavigationIndex: 0 }, "", ORIGIN);
  window.history.pushState({}, "", "/en/hr/review?tab=open#list");
  stopTracking = trackAppHistory();
});
afterEach(() => stopTracking());

const render = () =>
  renderWithIntl(
    <DraftGuardProvider>
      <HrReviewScreen />
    </DraftGuardProvider>,
    { locale: "en", workspace: false },
  );
async function nativeBack() {
  await act(async () => {
    const pop = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    window.history.back();
    await pop;
  });
}
const pick = (name: RegExp) =>
  fireEvent.click(screen.getByRole("checkbox", { name }));

it("bulk Mark absent certifies only the ticked missing days and consumes its dialog before the next native Back restores the origin", async () => {
  dispose.mockResolvedValue({
    ok: true,
    requestId: "m",
    value: { written: true, documentId: "d1", replayed: false, count: 2 },
  });
  render();
  // Only days without any record can be ticked.
  expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  pick(/Somchai/);
  pick(/Malee/);
  const bar = screen.getByTestId("hr-review-bulk");
  expect(bar).toHaveTextContent("2 days selected");
  fireEvent.click(within(bar).getByRole("button", { name: "Mark absent" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Mark 2 days absent",
  });
  const days = within(dialog).getByRole("list", { name: "Affected days" });
  expect(within(days).getAllByRole("listitem")).toHaveLength(2);
  expect(days).toHaveTextContent("Somchai");
  expect(days).toHaveTextContent("Malee");
  const confirm = within(dialog).getByRole("button", {
    name: "Certify 2 days absent",
  });
  expect(confirm).toBeDisabled();
  fireEvent.change(
    within(dialog).getByLabelText(/Reason for all selected days/),
    { target: { value: "No show, confirmed with the site lead" } },
  );
  fireEvent.click(confirm);
  await waitFor(() => expect(dispose).toHaveBeenCalledTimes(1));
  expect(dispose.mock.calls[0]![0]).toMatchObject({
    disposition: "ABSENT",
    reason: "No show, confirmed with the site lead",
    days: [
      { employeeId: "e1", businessDate: "2026-10-08", expectedRevision: 2 },
      { employeeId: "e2", businessDate: "2026-10-06", expectedRevision: 0 },
    ],
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() =>
    expect(screen.queryByTestId("hr-review-bulk")).toBeNull(),
  );
  expect(window.location.pathname).toBe("/en/hr/review");
  await nativeBack();
  expect(
    window.location.pathname + window.location.search + window.location.hash,
  ).toBe(ORIGIN);
});

it("native Back closes a clean bulk review and keeps the selection before the next Back leaves", async () => {
  render();
  pick(/Malee/);
  fireEvent.click(screen.getByRole("button", { name: "Mark non-working" }));
  await screen.findByRole("dialog", { name: "Mark 1 day non-working" });
  await nativeBack();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(window.location.pathname).toBe("/en/hr/review");
  expect(screen.getByTestId("hr-review-bulk")).toHaveTextContent(
    "1 day selected",
  );
  expect(dispose).not.toHaveBeenCalled();
  await nativeBack();
  expect(
    window.location.pathname + window.location.search + window.location.hash,
  ).toBe(ORIGIN);
});

it("a typed bulk reason asks before Back discards it", async () => {
  render();
  pick(/Somchai/);
  fireEvent.click(screen.getByRole("button", { name: "Mark absent" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(
    within(dialog).getByLabelText(/Reason for all selected days/),
    { target: { value: "Typed but not sent" } },
  );
  await act(async () => {
    window.history.back();
  });
  fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
  expect(
    within(
      screen.getByRole("dialog", { name: "Mark 1 day absent" }),
    ).getByLabelText(/Reason for all selected days/),
  ).toHaveValue("Typed but not sent");
  expect(dispose).not.toHaveBeenCalled();
});
