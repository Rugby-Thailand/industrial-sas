import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import {
  useSyncExternalStore,
  type ComponentProps,
  type MouseEvent,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

/**
 * UX-133: My requests covers every request type. A returned correction
 * and a pending leave request are both listed with their status and link
 * to their existing detail routes; the chosen type survives native Back.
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
    permissions: ["hr.self.access"],
    timezoneSupported: true,
    timezone: "Asia/Bangkok",
    today: "2026-10-12",
    identityKey: "requests-org:employee",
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
import { HrRequestsScreen } from "./RequestsScreen";

const envelope = (value: unknown) => ({ ok: true, value });
const requestsName = getFunctionName(hrRefs.requests);
const leaveName = getFunctionName(hrRefs.leaveHistory);

function App() {
  const path = useSyncExternalStore(subscribe, () => window.location.pathname);
  return /^\/(en|th)\/hr\/requests$/.test(path) ? (
    <main key="list">
      <HrRequestsScreen />
    </main>
  ) : (
    <main key={path}>
      <p>Detail {path}</p>
    </main>
  );
}
async function nativeBack() {
  await act(async () => {
    const pop = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    window.history.back();
    await pop;
  });
}

beforeEach(() => {
  state.query.mockReset();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/en/hr/today");
  state.query.mockImplementation((name: string) =>
    name === requestsName
      ? envelope({
          ok: true,
          today: "2026-10-12",
          timezone: "Asia/Bangkok",
          items: [
            {
              id: "correction-1",
              businessDate: "2026-10-08",
              status: "RETURNED",
              reason: "Forgot to clock out",
              version: 2,
              proposedStartAt: 1,
              proposedEndAt: 2,
              submittedAt: 1,
            },
          ],
          isDone: true,
          continueCursor: "",
        })
      : name === leaveName
        ? envelope({
            ok: true,
            page: [
              {
                _id: "leave-1",
                type: "ANNUAL",
                from: "2026-10-20",
                to: "2026-10-21",
                status: "PENDING",
              },
            ],
            isDone: true,
            continueCursor: "",
          })
        : undefined,
  );
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/en/hr/today");
});

describe("my requests", () => {
  it.each([
    ["en", "Leave", "Returned", "Annual leave", "Pending"],
    ["th", "การลา", "ส่งกลับให้แก้", "ลาพักร้อน", "รอตรวจ"],
  ] as const)(
    "My requests %s lists a returned correction and a pending leave, and Back keeps the leave type",
    async (locale, leaveKind, returned, annual, pending) => {
      window.history.pushState({}, "", `/${locale}/hr/requests?view=1#list`);
      renderWithIntl(<App />, { locale, workspace: false });
      const correction = screen
        .getAllByRole("link")
        .find(
          (link) => link.getAttribute("href") === "/hr/requests/correction-1",
        )!;
      expect(correction).toHaveAttribute("href", "/hr/requests/correction-1");
      expect(correction).toHaveTextContent(returned);
      fireEvent.click(screen.getByRole("radio", { name: leaveKind }));
      expect(
        Object.fromEntries(new URLSearchParams(window.location.search)),
      ).toEqual({ view: "1", kind: "leave" });
      const leave = await screen.findByRole("link", {
        name: new RegExp(annual),
      });
      expect(leave).toHaveAttribute("href", "/hr/leave/leave-1");
      expect(leave).toHaveTextContent(pending);
      expect(
        state.query.mock.calls.filter(([name]) => name === leaveName),
      ).toEqual(
        expect.arrayContaining([
          [leaveName, { paginationOpts: { numItems: 20, cursor: null } }],
        ]),
      );
      const listUrl = `${window.location.pathname}${window.location.search}`;
      act(() => leave.click());
      expect(window.location.pathname).toBe(`/${locale}/hr/leave/leave-1`);
      await nativeBack();
      expect(`${window.location.pathname}${window.location.search}`).toBe(
        listUrl,
      );
      await waitFor(() =>
        expect(screen.getByRole("radio", { name: leaveKind })).toBeChecked(),
      );
      expect(window.location.hash).toBe("#list");
    },
  );
});
