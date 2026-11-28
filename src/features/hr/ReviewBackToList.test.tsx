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
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

/**
 * Review's mobile "Back to the list" returns to whichever tracked page
 * opened the record (here Notifications), with its locale, query and hash,
 * in one step; Forward reopens the record and the next Back leaves it again.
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
    identityKey: "review-back-org:reviewer",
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
    usePathname: () => window.location.pathname.replace(/^\/(en|th)/, ""),
    useRouter: () => router,
  };
});

import { hrRefs } from "@/lib/convex/hrApi";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { HrNotificationsScreen } from "./NotificationsScreen";
import { HrReviewScreen } from "./ReviewScreen";

const envelope = (value: unknown) => ({ ok: true, value });
const noticesName = getFunctionName(hrRefs.reviewNotices);
const notifications = getFunctionName(hrRefs.notifications);

function App() {
  const path = useSyncExternalStore(subscribe, () => window.location.pathname);
  return (
    <main key={path}>
      {/\/hr\/notifications$/.test(path) ? (
        <HrNotificationsScreen />
      ) : /\/hr\/review$/.test(path) ? (
        <HrReviewScreen />
      ) : (
        <p>Page {path}</p>
      )}
    </main>
  );
}
async function nativeHistory(step: "back" | "forward") {
  await act(async () => {
    const pop = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    window.history[step]();
    await pop;
  });
}
const address = () =>
  window.location.pathname + window.location.search + window.location.hash;

beforeEach(() => {
  state.query.mockReset();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/th/hr/today");
  state.query.mockImplementation((name: string) =>
    name === noticesName || name === notifications
      ? envelope({
          ok: true,
          items:
            name === noticesName
              ? [
                  {
                    _id: "notice-1",
                    title: "Malee · E2",
                    createdAt: 3,
                    unread: true,
                    event: "CORRECTION_SUBMITTED",
                    resourceId: "correction-1",
                    subjectEmployeeId: "employee-2",
                    businessDate: "2026-10-09",
                  },
                ]
              : [],
          nextCursor: null,
          unreadCount: 1,
          unreadCountComplete: true,
        })
      : undefined,
  );
});
afterEach(cleanup);

it("Review's mobile Back to the list restores the Notifications origin in one step", async () => {
  const release = trackAppHistory();
  const origin = "/th/hr/notifications?view=review&unread=1#queue";
  try {
    window.history.pushState({}, "", origin);
    renderWithIntl(<App />, { locale: "th", workspace: false });
    const open = screen
      .getAllByRole("link")
      .find((link) =>
        link.getAttribute("href")?.startsWith("/hr/review?employee=employee-2"),
      )!;
    act(() => open.click());
    expect(address()).toBe(
      "/th/hr/review?employee=employee-2&date=2026-10-09&focus=decision",
    );
    fireEvent.click(screen.getByRole("button", { name: "กลับไปรายการ" }));
    await waitFor(() => expect(address()).toBe(origin));
    // Forward reopens the record; the next Back returns to Notifications and
    // the Back after that leaves it for the page before.
    await nativeHistory("forward");
    expect(window.location.pathname).toBe("/th/hr/review");
    await nativeHistory("back");
    expect(address()).toBe(origin);
    await nativeHistory("back");
    expect(address()).toBe("/th/hr/today");
  } finally {
    release();
  }
});
