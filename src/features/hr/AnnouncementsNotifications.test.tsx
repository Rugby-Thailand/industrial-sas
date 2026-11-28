import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { DraftGuardProvider } from "@/components/providers/DraftGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { guardedNavigate } from "@/lib/navigationGuard";

const state = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  access: {
    status: "READY",
    permissions: ["hr.self.access", "hr.admin.manage"],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    identityKey: "org:user",
    sites: [{ id: "warehouse-1", code: "WH-1", name: "Factory" }],
  },
}));
vi.mock("convex/react", () => ({
  // Like the real hook, a skipped query never runs.
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : state.query(getFunctionName(ref), args),
  // Like the real non-throwing hook: a thrown query error becomes a status.
  useQuery_experimental: ({
    query,
    args,
  }: {
    query: Parameters<typeof getFunctionName>[0];
    args: unknown;
  }) => {
    if (args === "skip") return { status: "pending" };
    try {
      const data = state.query(getFunctionName(query), args);
      return data === undefined
        ? { status: "pending" }
        : { status: "success", data };
    } catch (error) {
      return { status: "error", error };
    }
  },
  useMutation:
    (ref: Parameters<typeof getFunctionName>[0]) => (args: unknown) =>
      state.mutation(getFunctionName(ref), args),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => state.access,
  useHrCan: (code: string) => state.access.permissions.includes(code),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/hr/announcements",
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
import {
  HrAnnouncementDetailScreen,
  HrAnnouncementsScreen,
} from "./AnnouncementsScreen";
import { HrAnnouncementManageScreen } from "./AnnouncementManageScreen";
import { HrNotificationsScreen, notificationHref } from "./NotificationsScreen";
const envelope = (value: unknown) => ({ ok: true, value });
const announcement = () => ({
  _id: "notice-1",
  title: "Safety briefing",
  body: "Read <script>unsafe()</script> as text",
  status: "PUBLISHED",
  version: 5,
  publishedVersion: 2,
  publishedAt: Date.UTC(2026, 9, 12, 4),
  pinned: false,
  acknowledgmentRequired: true,
  audience: { mode: "SITES", warehouseIds: ["warehouse-1"] },
});
const detail = () => ({
  ok: true,
  announcement: announcement(),
  receipt: { _id: "receipt-1", contentVersion: 2 },
  authorName: "HR Manager",
});
const manage = (items: unknown[] = [], active = true) => ({
  ok: true,
  items,
  nextCursor: null,
  policy: active
    ? {
        config: {
          announcementAudience: "SITE",
          announcementAcknowledgment: false,
        },
      }
    : null,
});
beforeEach(() => {
  delete (state.access as { today?: string }).today;
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/leave");
  state.query.mockReset();
  state.mutation.mockReset();
  state.access.permissions = ["hr.self.access", "hr.admin.manage"];
  state.mutation.mockResolvedValue(
    envelope({ written: true, documentId: "notice-new", version: 1 }),
  );
  sessionStorage.clear();
});
afterEach(cleanup);
it("loads plain text without recording a receipt, then acknowledges the exact published version", async () => {
  state.query.mockReturnValue(envelope(detail()));
  const { container } = renderWithIntl(
    <HrAnnouncementDetailScreen announcementId="notice-1" />,
    { locale: "en" },
  );
  expect(screen.getByText(announcement().body)).toBeInTheDocument();
  expect(container.querySelector("script")).toBeNull();
  expect(state.mutation).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Acknowledge this version" }),
  );
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  expect(state.mutation.mock.calls[0]).toEqual([
    "hr/announcements:recordReceipt",
    expect.objectContaining({
      announcementId: "notice-1",
      contentVersion: 2,
      action: "ACKNOWLEDGE",
    }),
  ]);
});
it("archives retain readable history while formal acknowledgment is unavailable", () => {
  state.query.mockReturnValue(
    envelope({
      ...detail(),
      announcement: { ...announcement(), status: "ARCHIVED" },
    }),
  );
  renderWithIntl(<HrAnnouncementDetailScreen announcementId="notice-1" />, {
    locale: "en",
  });
  expect(screen.getByText(announcement().body)).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Acknowledge this version" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Mark read" })).toBeEnabled();
});
it("pinned filtering resets the server cursor and retains loaded notices when the policy is inactive", () => {
  state.query.mockReturnValue(
    envelope({
      ok: true,
      items: [
        {
          announcement: announcement(),
          receipt: { _id: "receipt-1", contentVersion: 2 },
          authorName: "HR",
        },
      ],
      nextCursor: "next-page",
      gate: "POLICY_NOT_ACTIVE",
    }),
  );
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(state.query).toHaveBeenLastCalledWith(
    "hr/announcements:self",
    expect.objectContaining({ cursor: "next-page" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Pinned" }));
  expect(state.query).toHaveBeenLastCalledWith("hr/announcements:self", {
    limit: 20,
    pinnedOnly: true,
  });
  expect(screen.getByText("Safety briefing")).toBeInTheDocument();
});
it("Needs acknowledgment reads the scoped server view and marks outstanding rows compactly", () => {
  state.query.mockReturnValue(
    envelope({
      ok: true,
      items: [
        {
          announcement: { ...announcement(), pinned: true },
          receipt: { _id: "receipt-1", contentVersion: 2 },
          authorName: "HR",
        },
      ],
      nextCursor: null,
      gate: null,
    }),
  );
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Needs acknowledgment" }));
  expect(state.query).toHaveBeenLastCalledWith("hr/announcements:self", {
    limit: 20,
    acknowledgmentDueOnly: true,
  });
  const row = screen.getByRole("link", { name: /Safety briefing/ });
  expect(row).toHaveTextContent("Needs acknowledgment");
  expect(row).toHaveTextContent("Pinned");
});
it("allows drafts without policy activation but refuses publication", async () => {
  state.query.mockReturnValue(envelope(manage([], false)));
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "New draft" }));
  fireEvent.change(screen.getByLabelText("Title", { exact: false }), {
    target: { value: "Holiday notice" },
  });
  fireEvent.change(screen.getByLabelText("Message", { exact: false }), {
    target: { value: "Office will close." },
  });
  fireEvent.click(screen.getByLabelText("WH-1 · Factory"));
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  expect(state.mutation.mock.calls[0]?.[0]).toBe("hr/announcements:saveDraft");
  expect(
    screen.getByRole("button", { name: "Publish saved draft" }),
  ).toBeDisabled();
});
it("revising published content creates another draft and preserves the original identifier", async () => {
  state.query.mockReturnValue(envelope(manage([announcement()])));
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Create revised draft" }));
  fireEvent.change(screen.getByLabelText("Title", { exact: false }), {
    target: { value: "Updated safety briefing" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  expect(state.mutation.mock.calls[0]?.[1]).toEqual(
    expect.objectContaining({
      replacesId: "notice-1",
      expectedVersion: 0,
      title: "Updated safety briefing",
    }),
  );
  expect(state.mutation.mock.calls[0]?.[1]).not.toHaveProperty(
    "announcementId",
  );
});
it("retries an uncertain publish verbatim and closes the draft only after confirmation", async () => {
  state.query.mockReturnValue(
    envelope(manage([{ ...announcement(), status: "DRAFT", version: 3 }])),
  );
  state.mutation
    .mockRejectedValueOnce(new Error("connection lost"))
    .mockResolvedValueOnce(
      envelope({ written: true, documentId: "notice-1", version: 4 }),
    );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Edit draft" }));
  fireEvent.click(screen.getByRole("button", { name: "Publish saved draft" }));
  await screen.findByTestId("hr-write-uncertain");
  expect(screen.getByLabelText("Title", { exact: false })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Try again safely" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(2));
  expect(state.mutation.mock.calls[1]).toEqual(state.mutation.mock.calls[0]);
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Publish saved draft" }),
    ).not.toBeInTheDocument(),
  );
});
it("shows bounded unread counts and offers another explicit batch without acknowledging notices", async () => {
  state.query.mockReturnValue(
    envelope({
      ok: true,
      items: [],
      nextCursor: null,
      unreadCount: 500,
      unreadCountComplete: false,
    }),
  );
  state.mutation.mockResolvedValue(
    envelope({ written: true, moreUnread: true, markedCount: 500 }),
  );
  renderWithIntl(<HrNotificationsScreen />, { locale: "en" });
  expect(screen.getByText("500+ unread")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Mark up to 500 read" }));
  await screen.findByText("More unread notifications remain");
  expect(state.mutation.mock.calls[0]?.[0]).toBe("hr/notifications:markAll");
  expect(state.mutation).toHaveBeenCalledTimes(1);
});
it("notification links stay within known employee records and encode resource identifiers", () => {
  const base = { _id: "n", title: "Update", createdAt: 1, unread: true };
  expect(
    notificationHref({
      ...base,
      event: "ANNOUNCEMENT_PUBLISHED",
      announcementId: "x/y",
    }),
  ).toBe("/hr/announcements/x%2Fy");
  expect(
    notificationHref({
      ...base,
      event: "CORRECTION_DECIDED",
      resourceId: "request-1",
    }),
  ).toBe("/hr/requests/request-1");
  expect(
    notificationHref({
      ...base,
      event: "UNKNOWN",
      resourceId: "https://outside.example",
    }),
  ).toBeUndefined();
});
it("business read refusals remain visible instead of an empty announcement list", () => {
  state.query.mockReturnValue(envelope({ ok: false, code: "HR_NOT_LINKED" }));
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  expect(screen.getByTestId("hr-error")).toBeInTheDocument();
  expect(screen.queryByText("No announcements")).not.toBeInTheDocument();
});
it("reading one notification records only notification status and keeps a safe link to its notice", async () => {
  state.query.mockReturnValue(
    envelope({
      ok: true,
      items: [
        {
          _id: "notification-1",
          title: "Safety briefing",
          createdAt: 1,
          unread: true,
          event: "ANNOUNCEMENT_PUBLISHED",
          announcementId: "notice-1",
        },
      ],
      nextCursor: null,
      unreadCount: 1,
      unreadCountComplete: true,
    }),
  );
  renderWithIntl(<HrNotificationsScreen />, { locale: "en" });
  expect(screen.getByRole("link", { name: "Open record" })).toHaveAttribute(
    "href",
    "/hr/announcements/notice-1",
  );
  fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  expect(state.mutation.mock.calls[0]).toEqual([
    "hr/notifications:markOne",
    expect.objectContaining({ notificationId: "notification-1" }),
  ]);
});
it("publication uses the newly saved version and an edited revision keeps its original link", async () => {
  const draft = {
    ...announcement(),
    status: "DRAFT",
    version: 3,
    replacesId: "previous-notice",
  };
  state.query.mockReturnValue(envelope(manage([draft])));
  state.mutation
    .mockResolvedValueOnce(
      envelope({ written: true, documentId: "notice-1", version: 4 }),
    )
    .mockResolvedValueOnce(
      envelope({ written: true, documentId: "notice-1", version: 5 }),
    );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Edit draft" }));
  fireEvent.change(screen.getByLabelText("Message", { exact: false }), {
    target: { value: "Please read the updated instructions." },
  });
  expect(
    screen.getByRole("button", { name: "Publish saved draft" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Publish saved draft" }),
    ).toBeEnabled(),
  );
  expect(state.mutation.mock.calls[0]?.[1]).toEqual(
    expect.objectContaining({
      announcementId: "notice-1",
      replacesId: "previous-notice",
      expectedVersion: 3,
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Publish saved draft" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(2));
  expect(state.mutation.mock.calls[1]).toEqual([
    "hr/announcements:publish",
    expect.objectContaining({ announcementId: "notice-1", expectedVersion: 4 }),
  ]);
});

it("guards an in-flight publication but allows navigation after an uncertain result while preserving retry", async () => {
  state.query.mockReturnValue(
    envelope(manage([{ ...announcement(), status: "DRAFT", version: 3 }])),
  );
  let reject: ((reason: Error) => void) | undefined;
  state.mutation.mockReturnValueOnce(
    new Promise((_resolve, refuse) => {
      reject = refuse;
    }),
  );
  renderWithIntl(
    <DraftGuardProvider>
      <HrAnnouncementManageScreen />
    </DraftGuardProvider>,
    { locale: "en" },
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit draft" }));
  fireEvent.click(screen.getByRole("button", { name: "Publish saved draft" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  const navigate = vi.fn();
  act(() => guardedNavigate(navigate));
  expect(navigate).not.toHaveBeenCalled();
  expect(await screen.findByTestId("navigation-guard-pending")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  await act(async () => {
    reject?.(new Error("connection lost"));
  });
  await screen.findByTestId("hr-write-uncertain");
  expect(screen.getByLabelText("Title", { exact: false })).toBeDisabled();
  act(() => guardedNavigate(navigate));
  act(() => {
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  });
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("button", { name: "Try again safely" }),
  ).toBeEnabled();
});

it("schedules only saved content and sends Bangkok calendar inputs without browser conversion", async () => {
  state.query.mockReturnValue(
    envelope(manage([{ ...announcement(), status: "DRAFT", version: 3 }])),
  );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Edit draft" }));
  fireEvent.change(screen.getByLabelText("Publish date (Asia/Bangkok)"), {
    target: { value: "2026-11-03" },
  });
  fireEvent.change(screen.getByLabelText("Publish time (Asia/Bangkok)"), {
    target: { value: "08:45" },
  });
  fireEvent.change(screen.getByLabelText("Message", { exact: false }), {
    target: { value: "Updated message" },
  });
  expect(
    screen.getByRole("button", { name: "Schedule saved draft" }),
  ).toBeDisabled();
  state.mutation.mockResolvedValueOnce(
    envelope({ written: true, documentId: "notice-1", version: 4 }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Schedule saved draft" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Schedule saved draft" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(2));
  expect(state.mutation.mock.calls[1]).toEqual([
    "hr/announcements:schedule",
    expect.objectContaining({
      announcementId: "notice-1",
      expectedVersion: 4,
      publishDate: "2026-11-03",
      publishTime: "08:45",
    }),
  ]);
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Schedule saved draft" }),
    ).not.toBeInTheDocument(),
  );
});
it("keeps a failed scheduled notice out of editing and receipts, with explicit return-to-draft recovery", async () => {
  state.query.mockReturnValue(
    envelope(
      manage([
        {
          ...announcement(),
          status: "SCHEDULED",
          version: 6,
          publishAt: Date.UTC(2026, 10, 3, 1, 45),
          scheduleError: "POLICY_NOT_ACTIVE",
          scheduleFailedAt: Date.UTC(2026, 10, 3, 1, 46),
        },
      ]),
    ),
  );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  expect(
    screen.getByText("Scheduled publication did not complete"),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Create revised draft" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Edit draft" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Recipient receipts" }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Cancel schedule and return to draft" }),
  );
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  expect(state.mutation.mock.calls[0]).toEqual([
    "hr/announcements:cancelSchedule",
    expect.objectContaining({ announcementId: "notice-1", expectedVersion: 6 }),
  ]);
});
it("guards pending scheduling and retries the exact uncertain command before closing the editor", async () => {
  state.query.mockReturnValue(
    envelope(manage([{ ...announcement(), status: "DRAFT", version: 3 }])),
  );
  let reject: ((reason: Error) => void) | undefined;
  state.mutation
    .mockReturnValueOnce(
      new Promise((_resolve, refuse) => {
        reject = refuse;
      }),
    )
    .mockResolvedValueOnce(
      envelope({ written: true, documentId: "notice-1", version: 4 }),
    );
  renderWithIntl(
    <DraftGuardProvider>
      <HrAnnouncementManageScreen />
    </DraftGuardProvider>,
    { locale: "en" },
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit draft" }));
  fireEvent.change(screen.getByLabelText("Publish date (Asia/Bangkok)"), {
    target: { value: "2026-11-03" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Schedule saved draft" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  const navigate = vi.fn();
  act(() => guardedNavigate(navigate));
  expect(navigate).not.toHaveBeenCalled();
  expect(await screen.findByTestId("navigation-guard-pending")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  await act(async () => {
    reject?.(new Error("connection lost"));
  });
  await screen.findByTestId("hr-write-uncertain");
  expect(screen.getByLabelText("Publish date (Asia/Bangkok)")).toBeDisabled();
  act(() => guardedNavigate(navigate));
  act(() =>
    window.dispatchEvent(new PopStateEvent("popstate", { state: null })),
  );
  expect(navigate).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Try again safely" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(2));
  expect(state.mutation.mock.calls[1]).toEqual(state.mutation.mock.calls[0]);
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Schedule saved draft" }),
    ).not.toBeInTheDocument(),
  );
});
it("does not schedule a new or unsaved draft without an activated policy", () => {
  state.query.mockReturnValue(envelope(manage([], false)));
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "New draft" }));
  fireEvent.change(screen.getByLabelText("Publish date (Asia/Bangkok)"), {
    target: { value: "2026-11-03" },
  });
  expect(
    screen.getByRole("button", { name: "Schedule saved draft" }),
  ).toBeDisabled();
  expect(state.mutation).not.toHaveBeenCalled();
});

it.each(["native", "explicit"] as const)(
  "%s close consumes announcement editing before the next Back restores the originating page",
  async (method) => {
    state.query.mockReturnValue(envelope(manage()));
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/th/hr/today?q=kept#origin",
    );
    const stop = trackAppHistory();
    try {
      window.history.pushState(
        {},
        "",
        "/en/hr/announcements/manage?kept=yes#list",
      );
      renderWithIntl(
        <DraftGuardProvider>
          <HrAnnouncementManageScreen />
        </DraftGuardProvider>,
        { locale: "en" },
      );
      fireEvent.click(screen.getByRole("button", { name: "New draft" }));
      expect(screen.getByLabelText(/Title/)).toBeInTheDocument();
      await act(async () => {
        if (method === "native") window.history.back();
        else
          fireEvent.click(
            screen.getByRole("button", { name: "Cancel editing" }),
          );
      });
      await waitFor(() => expect(screen.queryByLabelText(/Title/)).toBeNull());
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/en/hr/announcements/manage?kept=yes#list");
      await act(async () => {
        window.history.back();
      });
      await waitFor(() =>
        expect(
          window.location.pathname +
            window.location.search +
            window.location.hash,
        ).toBe("/th/hr/today?q=kept#origin"),
      );
    } finally {
      stop();
    }
  },
);

it("nested receipt Back retains the announcement draft, while editor Back still requires discard", async () => {
  state.query.mockImplementation((name: string) =>
    name === "hr/announcements:receipts"
      ? envelope({ ok: true, items: [], recipientCount: 0, nextCursor: null })
      : envelope(manage([announcement()])),
  );
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/hr/announcements/manage?kept=yes#list",
  );
  const stop = trackAppHistory();
  try {
    renderWithIntl(
      <DraftGuardProvider>
        <HrAnnouncementManageScreen />
      </DraftGuardProvider>,
      { locale: "en" },
    );
    fireEvent.click(screen.getByRole("button", { name: "New draft" }));
    fireEvent.change(screen.getByLabelText(/Title/), {
      target: { value: "Unsent safety notice" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Recipient receipts" }));
    expect(
      screen.getByRole("button", { name: "Close receipts" }),
    ).toBeInTheDocument();
    await act(async () => {
      window.history.back();
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Close receipts" }),
      ).toBeNull(),
    );
    expect(screen.getByLabelText(/Title/)).toHaveValue("Unsent safety notice");
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => {
      window.history.back();
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Keep editing" }),
    );
    expect(screen.getByLabelText(/Title/)).toHaveValue("Unsent safety notice");
  } finally {
    stop();
  }
});
it("keeps the outstanding acknowledgment beside the notice through pending and refusal, then focuses the dated receipt", async () => {
  state.query.mockReturnValue(envelope(detail()));
  let settle: (value: unknown) => void = () => undefined;
  state.mutation
    .mockResolvedValueOnce(
      envelope({
        written: false,
        error: { code: "ANNOUNCEMENT_STALE" },
      }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
  renderWithIntl(<HrAnnouncementDetailScreen announcementId="notice-1" />, {
    locale: "en",
  });
  const bar = screen.getByRole("region", { name: "Needs acknowledgment" });
  expect(bar).toContainElement(
    screen.getByRole("button", { name: "Acknowledge this version" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Acknowledge this version" }),
  );
  await screen.findByTestId("hr-write-refused");
  // A refusal keeps the notice and its outstanding action in place.
  expect(screen.getByText(announcement().body)).toBeInTheDocument();
  expect(
    screen.getByRole("region", { name: "Needs acknowledgment" }),
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Acknowledge this version" }),
  );
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("status")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Acknowledge this version" }),
  ).toBeDisabled();
  await act(async () => {
    settle(
      envelope({
        written: true,
        documentId: "receipt-1",
        replayed: false,
        readAt: Date.UTC(2026, 9, 13, 2),
        acknowledgedAt: Date.UTC(2026, 9, 13, 2),
      }),
    );
  });
  const receipt = await screen.findByTestId("announcement-ack-receipt");
  expect(receipt).toHaveTextContent("Acknowledged on");
  expect(receipt).toHaveFocus();
  expect(
    screen.queryByRole("region", { name: "Needs acknowledgment" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText(announcement().body)).toBeInTheDocument();
});
const counted = (overrides: Record<string, unknown> = {}) => ({
  announcementId: "notice-1",
  status: "COUNTED",
  recipientCount: 3,
  acknowledged: 1,
  pending: 2,
  remindable: true,
  remindedByYouOn: null,
  ...overrides,
});
const followUpQueries =
  (item: Record<string, unknown>) => (name: string, args: unknown) => {
    if (name === "hr/announcements:manage")
      return envelope(manage([announcement()]));
    if (name === "hr/announcementFollowUp:acknowledgmentCounts")
      return envelope({ ok: true, items: [item] });
    if (name === "hr/announcementFollowUp:countOnDemand")
      return envelope({ ok: true, ...counted() });
    if (name === "hr/announcements:receipts")
      return envelope({
        ok: true,
        recipientCount: 3,
        nextCursor: null,
        items: (args as { pendingOnly?: boolean }).pendingOnly
          ? [{ _id: "r-2", employeeCode: "E2", employeeName: "Pending" }]
          : [],
      });
    return undefined;
  };
const reminderResult = {
  written: true,
  documentId: "batch-1",
  replayed: false,
  localDate: "2026-11-02",
  pending: 2,
  sent: 2,
  alreadyReminded: 0,
  notEmployed: 0,
  outOfScope: 0,
};
it("shows manager acknowledgment counts, filters pending receipts and sends one reminder request", async () => {
  state.query.mockImplementation(followUpQueries(counted()));
  state.mutation.mockResolvedValue(envelope(reminderResult));
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  // One bounded counts read for the whole page.
  expect(state.query).toHaveBeenCalledWith(
    "hr/announcementFollowUp:acknowledgmentCounts",
    { announcementIds: ["notice-1"] },
  );
  expect(screen.getByText("Acknowledged 1/3")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Remind again" }));
  await screen.findByText("Reminder sent to 2 recipients");
  expect(state.mutation).toHaveBeenCalledTimes(1);
  expect(state.mutation.mock.calls[0]).toEqual([
    "hr/announcementFollowUp:remind",
    expect.objectContaining({ announcementId: "notice-1", contentVersion: 2 }),
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Recipient receipts" }));
  fireEvent.click(screen.getByRole("button", { name: "Not yet acknowledged" }));
  expect(state.query).toHaveBeenLastCalledWith("hr/announcements:receipts", {
    announcementId: "notice-1",
    limit: 20,
    pendingOnly: true,
  });
  expect(screen.getByText("E2 · Pending")).toBeInTheDocument();
});
it("retries an uncertain reminder after reload with the same request and shows the original sent and skipped counts", async () => {
  state.query.mockImplementation(followUpQueries(counted()));
  state.mutation.mockRejectedValueOnce(new Error("connection lost"));
  const first = renderWithIntl(<HrAnnouncementManageScreen />, {
    locale: "en",
  });
  fireEvent.click(screen.getByRole("button", { name: "Remind again" }));
  await screen.findByTestId("hr-write-uncertain");
  first.unmount();
  state.mutation.mockResolvedValueOnce(
    envelope({
      ...reminderResult,
      replayed: true,
      sent: 1,
      alreadyReminded: 0,
      notEmployed: 1,
      outOfScope: 0,
    }),
  );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  // The unknown outcome keeps the action locked after the reload.
  await screen.findByTestId("hr-write-uncertain");
  expect(screen.getByRole("button", { name: "Remind again" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Try again safely" }));
  await screen.findByText("Reminder sent to 1 recipient");
  expect(
    screen.getByText(
      "Not sent: 0 already reminded today, 1 not employed today, 0 outside your sites.",
    ),
  ).toBeInTheDocument();
  expect(state.mutation).toHaveBeenCalledTimes(2);
  expect(state.mutation.mock.calls[1]).toEqual(state.mutation.mock.calls[0]);
  expect(screen.getByRole("button", { name: "Remind again" })).toBeEnabled();
});
it("counts a legacy notice only when the manager asks", () => {
  state.query.mockImplementation(
    followUpQueries({
      announcementId: "notice-1",
      status: "UNCOUNTED",
      remindable: true,
    }),
  );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  expect(
    state.query.mock.calls.some(
      ([name]) => name === "hr/announcementFollowUp:countOnDemand",
    ),
  ).toBe(false);
  fireEvent.click(
    screen.getByRole("button", { name: "Count acknowledgments" }),
  );
  expect(state.query).toHaveBeenCalledWith(
    "hr/announcementFollowUp:countOnDemand",
    { announcementId: "notice-1" },
  );
  expect(screen.getByText("Acknowledged 1/3")).toBeInTheDocument();
});
it("re-enables Remind again when the organization-local day rolls over", () => {
  // The shared HR business date (refreshed at local midnight and on focus).
  const access = state.access as { today?: string };
  access.today = "2026-11-02";
  state.query.mockImplementation(
    followUpQueries(counted({ remindedByYouOn: "2026-11-02" })),
  );
  const view = renderWithIntl(<HrAnnouncementManageScreen />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(screen.getByRole("button", { name: "Remind again" })).toBeDisabled();
  expect(
    screen.getByText(
      "Today's reminders were sent. You can remind again tomorrow.",
    ),
  ).toBeInTheDocument();
  access.today = "2026-11-03";
  view.rerender(<HrAnnouncementManageScreen />);
  expect(screen.getByRole("button", { name: "Remind again" })).toBeEnabled();
});
it("keeps Remind again enabled when only another manager or another scope reminded today", () => {
  (state.access as { today?: string }).today = "2026-11-02";
  state.query.mockImplementation(followUpQueries(counted()));
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  expect(screen.getByRole("button", { name: "Remind again" })).toBeEnabled();
});
it("keeps the reminder result when counts switch from an on-demand count to the live counter", async () => {
  let item: Record<string, unknown> = {
    announcementId: "notice-1",
    status: "UNCOUNTED",
    remindable: true,
  };
  state.query.mockImplementation((name: string, args: unknown) =>
    followUpQueries(item)(name, args),
  );
  state.mutation.mockResolvedValue(envelope(reminderResult));
  const view = renderWithIntl(<HrAnnouncementManageScreen />, {
    locale: "en",
    preserveProviders: true,
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Count acknowledgments" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Remind again" }));
  await screen.findByText("Reminder sent to 2 recipients");
  item = counted();
  view.rerender(<HrAnnouncementManageScreen />);
  expect(screen.getByText("Reminder sent to 2 recipients")).toBeInTheDocument();
  expect(state.mutation).toHaveBeenCalledTimes(1);
});
it("moves focus to the counted summary and announces it after Count acknowledgments", () => {
  state.query.mockImplementation(
    followUpQueries({
      announcementId: "notice-1",
      status: "UNCOUNTED",
      remindable: true,
    }),
  );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  const button = screen.getByRole("button", { name: "Count acknowledgments" });
  button.focus();
  fireEvent.click(button);
  const summary = screen.getByTestId("announcement-ack-summary");
  expect(summary).toHaveFocus();
  expect(summary).toHaveAttribute("role", "status");
  expect(summary).toHaveAttribute("aria-live", "polite");
  expect(summary).toHaveTextContent("Acknowledged 1/3");
});
it("offers Not yet acknowledged only for notices that require acknowledgment", () => {
  state.query.mockImplementation((name: string, args: unknown) =>
    name === "hr/announcements:manage"
      ? envelope(manage([{ ...announcement(), acknowledgmentRequired: false }]))
      : followUpQueries(counted())(name, args),
  );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Recipient receipts" }));
  expect(
    screen.queryByRole("button", { name: "Not yet acknowledged" }),
  ).not.toBeInTheDocument();
  expect(state.query).toHaveBeenLastCalledWith("hr/announcements:receipts", {
    announcementId: "notice-1",
    limit: 20,
  });
});
const uncounted = {
  announcementId: "notice-1",
  status: "UNCOUNTED",
  remindable: true,
};
it("keeps focus on one status region when the on-demand count is refused", () => {
  state.query.mockImplementation((name: string, args: unknown) =>
    name === "hr/announcementFollowUp:countOnDemand"
      ? envelope({ ok: false, code: "ANNOUNCEMENT_AUDIENCE_LIMIT" })
      : followUpQueries(uncounted)(name, args),
  );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  const button = screen.getByRole("button", { name: "Count acknowledgments" });
  button.focus();
  fireEvent.click(button);
  const region = screen.getByTestId("announcement-ack-summary");
  expect(region).toHaveFocus();
  expect(region).toHaveAttribute("role", "status");
  expect(region).toHaveTextContent(
    "This audience exceeds the supported publication size.",
  );
});
it("keeps focus on the same status region from loading until a live counter arrives", () => {
  let item: Record<string, unknown> = uncounted;
  state.query.mockImplementation((name: string, args: unknown) =>
    name === "hr/announcementFollowUp:countOnDemand"
      ? undefined
      : followUpQueries(item)(name, args),
  );
  const view = renderWithIntl(<HrAnnouncementManageScreen />, {
    locale: "en",
    preserveProviders: true,
  });
  const button = screen.getByRole("button", { name: "Count acknowledgments" });
  button.focus();
  fireEvent.click(button);
  const region = screen.getByTestId("announcement-ack-summary");
  expect(region).toHaveFocus();
  expect(region).toHaveTextContent("Counting acknowledgments…");
  item = counted();
  view.rerender(<HrAnnouncementManageScreen />);
  expect(screen.getByTestId("announcement-ack-summary")).toBe(region);
  expect(region).toHaveFocus();
  expect(region).toHaveTextContent("Acknowledged 1/3");
});
it("says everyone acknowledged only on an empty first page of Not yet acknowledged", () => {
  state.query.mockImplementation((name: string, args: unknown) => {
    if (name !== "hr/announcements:receipts")
      return followUpQueries(counted())(name, args);
    const { pendingOnly, cursor } = args as {
      pendingOnly?: boolean;
      cursor?: string;
    };
    if (!pendingOnly)
      return envelope({
        ok: true,
        recipientCount: 3,
        nextCursor: null,
        items: [],
      });
    return envelope({
      ok: true,
      recipientCount: 3,
      nextCursor: cursor ? null : "pending-2",
      items: cursor
        ? []
        : [{ _id: "r-1", employeeCode: "E1", employeeName: "Still pending" }],
    });
  });
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Recipient receipts" }));
  fireEvent.click(screen.getByRole("button", { name: "Not yet acknowledged" }));
  const receiptsNext = screen.getAllByRole("button", { name: "Next" }).at(-1)!;
  fireEvent.click(receiptsNext);
  expect(screen.queryByText("Everyone has acknowledged.")).toBeNull();
  expect(
    screen.getByText(
      "No one on this page still needs to acknowledge. Earlier pages may still list people who have not.",
    ),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Back to first page" }));
  expect(state.query).toHaveBeenLastCalledWith("hr/announcements:receipts", {
    announcementId: "notice-1",
    limit: 20,
    pendingOnly: true,
  });
  expect(screen.getByText("E1 · Still pending")).toBeInTheDocument();
});
it("describes a completed reminder run accurately in Thai", () => {
  (state.access as { today?: string }).today = "2026-11-02";
  state.query.mockImplementation(
    followUpQueries(counted({ remindedByYouOn: "2026-11-02" })),
  );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "th" });
  expect(
    screen.getByText("ส่งการเตือนของวันนี้แล้ว เตือนอีกครั้งได้พรุ่งนี้"),
  ).toBeInTheDocument();
});
it("a pending reminder holds Next, guarded navigation and native Back until it settles, then the next Back leaves", async () => {
  const stop = trackAppHistory();
  try {
    window.history.pushState({}, "", "/en/hr/announcements/manage");
    state.query.mockImplementation((name: string, args: unknown) =>
      name === "hr/announcements:manage"
        ? envelope({ ...manage([announcement()]), nextCursor: "manage-2" })
        : followUpQueries(counted())(name, args),
    );
    let settle: (value: unknown) => void = () => undefined;
    state.mutation.mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    renderWithIntl(
      <DraftGuardProvider>
        <HrAnnouncementManageScreen />
      </DraftGuardProvider>,
      { locale: "en", preserveProviders: true },
    );
    const next = () => screen.getAllByRole("button", { name: "Next" }).at(-1)!;
    expect(next()).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Remind again" }));
    await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
    // Paging would unmount the row while its reminder is unresolved.
    expect(next()).toBeDisabled();
    const navigate = vi.fn();
    act(() => guardedNavigate(navigate));
    expect(navigate).not.toHaveBeenCalled();
    expect(await screen.findByTestId("navigation-guard-pending")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await act(async () => {
      window.history.back();
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
    });
    // Native Back is held on this page with the same pending notice.
    expect(window.location.pathname).toBe("/en/hr/announcements/manage");
    expect(await screen.findByTestId("navigation-guard-pending")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByRole("button", { name: "Remind again" })).toBeDisabled();
    expect(next()).toBeDisabled();
    await act(async () => {
      settle(envelope(reminderResult));
    });
    await screen.findByText("Reminder sent to 2 recipients");
    expect(next()).toBeEnabled();
    act(() => guardedNavigate(navigate));
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    await act(async () => {
      window.history.back();
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
    });
    expect(window.location.pathname).toBe("/en/hr/leave");
  } finally {
    stop();
  }
});
it("shows a compact retryable failure when the bulk counts read fails", () => {
  let failCounts = true;
  state.query.mockImplementation((name: string, args: unknown) =>
    name === "hr/announcementFollowUp:acknowledgmentCounts" && failCounts
      ? { ok: false, requestId: "counts-failed" }
      : followUpQueries(counted())(name, args),
  );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  expect(screen.getByTestId("announcement-counts-failed")).toHaveTextContent(
    "Acknowledgment counts could not be loaded.",
  );
  expect(screen.getByText("Safety briefing")).toBeInTheDocument();
  failCounts = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.queryByTestId("announcement-counts-failed")).toBeNull();
  expect(screen.getByText("Acknowledged 1/3")).toBeInTheDocument();
});
it("shows the counts failure in Thai", () => {
  state.query.mockImplementation((name: string, args: unknown) =>
    name === "hr/announcementFollowUp:acknowledgmentCounts"
      ? { ok: false, requestId: "counts-failed" }
      : followUpQueries(counted())(name, args),
  );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "th" });
  expect(screen.getByTestId("announcement-counts-failed")).toHaveTextContent(
    "โหลดจำนวนการยืนยันรับทราบไม่สำเร็จ",
  );
  expect(screen.getByRole("button", { name: "ลองอีกครั้ง" })).toBeVisible();
});
it.each([
  [
    "en",
    "Nobody you can reach was waiting for a reminder today. You can remind again tomorrow.",
  ],
  [
    "th",
    "วันนี้ไม่มีผู้ที่ยังไม่รับทราบในขอบเขตของคุณที่ต้องเตือน เตือนอีกครั้งได้พรุ่งนี้",
  ],
] as const)(
  "describes today's zero-send run from its stored counts after a reload (%s)",
  (locale, text) => {
    (state.access as { today?: string }).today = "2026-11-02";
    state.query.mockImplementation(
      followUpQueries(
        counted({ remindedByYouOn: "2026-11-02", remindedByYouSent: 0 }),
      ),
    );
    renderWithIntl(<HrAnnouncementManageScreen />, { locale });
    expect(screen.getByText(text)).toBeInTheDocument();
  },
);
it("a pending reminder stays owned by the screen when a live update drops its row, holding Next, guarded navigation and native Back until it settles", async () => {
  const stop = trackAppHistory();
  try {
    window.history.pushState({}, "", "/en/hr/announcements/manage");
    let rows: unknown[] = [announcement()];
    state.query.mockImplementation((name: string, args: unknown) =>
      name === "hr/announcements:manage"
        ? envelope({ ...manage(rows), nextCursor: "manage-2" })
        : followUpQueries(counted())(name, args),
    );
    let settle: (value: unknown) => void = () => undefined;
    state.mutation.mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    const view = renderWithIntl(
      <DraftGuardProvider>
        <HrAnnouncementManageScreen />
      </DraftGuardProvider>,
      { locale: "en", preserveProviders: true },
    );
    const next = () => screen.getAllByRole("button", { name: "Next" }).at(-1)!;
    fireEvent.click(screen.getByRole("button", { name: "Remind again" }));
    await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
    // Site access changed: the live list no longer contains the row.
    rows = [];
    view.rerender(
      <DraftGuardProvider>
        <HrAnnouncementManageScreen />
      </DraftGuardProvider>,
    );
    expect(screen.queryByText("Safety briefing")).toBeNull();
    expect(next()).toBeDisabled();
    const navigate = vi.fn();
    act(() => guardedNavigate(navigate));
    expect(navigate).not.toHaveBeenCalled();
    expect(await screen.findByTestId("navigation-guard-pending")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await act(async () => {
      window.history.back();
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
    });
    expect(window.location.pathname).toBe("/en/hr/announcements/manage");
    expect(await screen.findByTestId("navigation-guard-pending")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(next()).toBeDisabled();
    await act(async () => {
      settle(envelope(reminderResult));
    });
    await waitFor(() => expect(next()).toBeEnabled());
    act(() => guardedNavigate(navigate));
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
  } finally {
    stop();
  }
});
it("turns a thrown counts query error into the retryable notice while the list stays", () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    let throwCounts = true;
    state.query.mockImplementation((name: string, args: unknown) => {
      if (
        name === "hr/announcementFollowUp:acknowledgmentCounts" &&
        throwCounts
      )
        throw new Error(
          "[CONVEX Q(hr/announcementFollowUp:acknowledgmentCounts)] Server Error",
        );
      return followUpQueries(counted())(name, args);
    });
    renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
    expect(screen.getByText("Safety briefing")).toBeInTheDocument();
    expect(screen.getByTestId("announcement-counts-failed")).toHaveTextContent(
      "Acknowledgment counts could not be loaded.",
    );
    throwCounts = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.queryByTestId("announcement-counts-failed")).toBeNull();
    expect(screen.getByText("Acknowledged 1/3")).toBeInTheDocument();
  } finally {
    quiet.mockRestore();
  }
});
it("Try again retries only the counts read: pin feedback, a pending pin and focus survive and the outcome is announced", async () => {
  let failCounts = true;
  state.query.mockImplementation((name: string, args: unknown) =>
    name === "hr/announcementFollowUp:acknowledgmentCounts" && failCounts
      ? { ok: false, requestId: "counts-failed" }
      : followUpQueries(counted())(name, args),
  );
  state.mutation.mockResolvedValueOnce(
    envelope({ written: false, error: { code: "ANNOUNCEMENT_STALE" } }),
  );
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Pin announcement" }));
  const refusal = await screen.findByTestId("hr-write-refused");
  failCounts = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  const region = screen.getByTestId("announcement-counts-status");
  expect(region).toHaveFocus();
  expect(region).toHaveAttribute("role", "status");
  expect(region).toHaveTextContent("Acknowledgment counts loaded.");
  // Unrelated write feedback is untouched.
  expect(screen.getByTestId("hr-write-refused")).toBe(refusal);
  // A pin still pending keeps its control through another retry.
  let settlePin: (value: unknown) => void = () => undefined;
  state.mutation.mockReturnValueOnce(
    new Promise((resolve) => {
      settlePin = resolve;
    }),
  );
  const pin = screen.getByRole("button", { name: "Pin announcement" });
  fireEvent.click(pin);
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(2));
  failCounts = true;
  fireEvent.click(screen.getByRole("button", { name: "Pin announcement" }));
  // Force the counts read to answer again (a live update) and fail.
  fireEvent.click(screen.getByRole("button", { name: "Recipient receipts" }));
  fireEvent.click(screen.getByRole("button", { name: "Close receipts" }));
  const retry = await screen.findByRole("button", { name: "Try again" });
  failCounts = false;
  fireEvent.click(retry);
  expect(screen.getByTestId("announcement-counts-status")).toHaveFocus();
  expect(screen.getByRole("button", { name: "Pin announcement" })).toBe(pin);
  expect(pin).toBeDisabled();
  await act(async () => {
    settlePin(envelope({ written: true, documentId: "notice-1", version: 6 }));
  });
  expect(state.mutation).toHaveBeenCalledTimes(2);
});
it("a pending reminder keeps Next, guarded navigation and native Back held across an HR access reload that remounts the screen", async () => {
  const stop = trackAppHistory();
  const access = state.access as { status: string };
  try {
    window.history.pushState({}, "", "/en/hr/announcements/manage");
    state.query.mockImplementation((name: string, args: unknown) =>
      name === "hr/announcements:manage"
        ? envelope({ ...manage([announcement()]), nextCursor: "manage-2" })
        : followUpQueries(counted())(name, args),
    );
    let settle: (value: unknown) => void = () => undefined;
    state.mutation.mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    const ui = () => (
      <DraftGuardProvider>
        <HrAnnouncementManageScreen />
      </DraftGuardProvider>
    );
    const view = renderWithIntl(ui(), {
      locale: "en",
      preserveProviders: true,
    });
    const next = () => screen.getAllByRole("button", { name: "Next" }).at(-1)!;
    fireEvent.click(screen.getByRole("button", { name: "Remind again" }));
    await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
    // HR access reloads: the whole manage content unmounts and remounts.
    access.status = "LOADING";
    view.rerender(ui());
    expect(screen.queryByText("Safety briefing")).toBeNull();
    access.status = "READY";
    view.rerender(ui());
    expect(screen.getByRole("button", { name: "Remind again" })).toBeDisabled();
    expect(next()).toBeDisabled();
    const navigate = vi.fn();
    act(() => guardedNavigate(navigate));
    expect(navigate).not.toHaveBeenCalled();
    expect(await screen.findByTestId("navigation-guard-pending")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await act(async () => {
      window.history.back();
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
    });
    // Native Back is held on this page.
    expect(window.location.pathname).toBe("/en/hr/announcements/manage");
    const notice = screen.queryByTestId("navigation-guard-pending");
    if (notice)
      fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(next()).toBeDisabled();
    await act(async () => {
      settle(envelope(reminderResult));
    });
    await screen.findByText("Reminder sent to 2 recipients");
    expect(next()).toBeEnabled();
    act(() => guardedNavigate(navigate));
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    // Once settled, the next Back leaves the manage page.
    await act(async () => {
      window.history.back();
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
    });
    expect(window.location.pathname).toBe("/en/hr/leave");
  } finally {
    access.status = "READY";
    stop();
  }
});
it("a reminder without an answer becomes result unknown after the deadline, releases paging and retries the same request", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    state.query.mockImplementation((name: string, args: unknown) =>
      name === "hr/announcements:manage"
        ? envelope({ ...manage([announcement()]), nextCursor: "manage-2" })
        : followUpQueries(counted())(name, args),
    );
    state.mutation
      .mockReturnValueOnce(new Promise(() => undefined))
      .mockResolvedValueOnce(envelope({ ...reminderResult, replayed: true }));
    renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
    const next = () => screen.getAllByRole("button", { name: "Next" }).at(-1)!;
    fireEvent.click(screen.getByRole("button", { name: "Remind again" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(state.mutation).toHaveBeenCalledTimes(1);
    expect(next()).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(screen.getByTestId("hr-write-uncertain")).toBeInTheDocument();
    expect(next()).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Try again safely" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(state.mutation).toHaveBeenCalledTimes(2);
    expect(state.mutation.mock.calls[1]).toEqual(state.mutation.mock.calls[0]);
    expect(
      screen.getByText("Reminder sent to 2 recipients"),
    ).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});
it("turns a thrown on-demand count error into the inline, retryable, focused status", () => {
  let throwCount = true;
  state.query.mockImplementation((name: string, args: unknown) => {
    if (name === "hr/announcementFollowUp:countOnDemand" && throwCount)
      throw new Error(
        "[CONVEX Q(hr/announcementFollowUp:countOnDemand)] Server Error",
      );
    return followUpQueries(uncounted)(name, args);
  });
  renderWithIntl(<HrAnnouncementManageScreen />, { locale: "en" });
  fireEvent.click(
    screen.getByRole("button", { name: "Count acknowledgments" }),
  );
  const region = screen.getByTestId("announcement-ack-summary");
  expect(region).toHaveFocus();
  expect(region).toHaveAttribute("role", "status");
  expect(region).toHaveTextContent(
    "Acknowledgment counts could not be loaded.",
  );
  expect(screen.getByText("Safety briefing")).toBeInTheDocument();
  throwCount = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(state.query).toHaveBeenLastCalledWith(
    "hr/announcementFollowUp:countOnDemand",
    { announcementId: "notice-1", attempt: 1 },
  );
  expect(region).toHaveFocus();
  expect(region).toHaveTextContent("Acknowledged 1/3");
});
