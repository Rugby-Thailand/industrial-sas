import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { hrRefs } from "@/lib/convex/hrApi";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { guardedNavigate } from "@/lib/navigationGuard";

const state = vi.hoisted(() => ({
  query: vi.fn(),
  /** Reads asked once: the audience numbers and who has confirmed. */
  once: vi.fn(),
  mutation: vi.fn(),
  access: {
    status: "READY",
    permissions: ["hr.self.access", "hr.announcements.manage"],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    identityKey: "org:user",
    sites: [{ id: "warehouse-1", code: "WH-1", name: "Factory" }],
  },
}));
const client = vi.hoisted(() => ({
  query: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    Promise.resolve(state.once(getFunctionName(ref), args)),
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    state.query(getFunctionName(ref), args),
  useMutation: getTestMutation,
  useConvex: () => client,
}));
vi.mock("next/navigation", async (original) => ({
  ...((await original()) as object),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => state.access,
  useHrCan: (code: string) => state.access.permissions.includes(code),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/hr/announcements",
  Link: ({
    children,
    href,
    onClick,
  }: {
    children: ReactNode;
    href: string;
    onClick?: () => void;
  }) => (
    <a href={href} onClick={onClick}>
      {children}
    </a>
  ),
}));
import { HrAnnouncementsScreen } from "./AnnouncementsScreen";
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
type Announcement = ReturnType<typeof announcement> & Record<string, unknown>;
const receipt = (over: Record<string, unknown> = {}) => ({
  _id: "receipt-1",
  contentVersion: 2,
  ...over,
});
const item = (
  over: { [Key in keyof Announcement]?: Announcement[Key] | undefined } = {},
  own: ReturnType<typeof receipt> | null = null,
) => ({
  announcement: { ...announcement(), ...over },
  receipt: own,
  authorName: "HR Manager",
  manageable: true,
});
/** A notice as somebody without the permission receives it. */
const mine = (...args: Parameters<typeof item>) => ({
  ...item(...args),
  manageable: undefined,
});
const draft = (over: Partial<Announcement> = {}) =>
  item({ status: "DRAFT", version: 3, ...over });
const feed = (items: unknown[] = [], active = true) => ({
  ok: true,
  items,
  nextCursor: null as string | null,
  policy: active
    ? {
        config: {
          announcementAudience: "ORGANIZATION",
          announcementAcknowledgment: false,
        },
      }
    : null,
});
const audience = (over: Record<string, unknown> = {}) => ({
  ok: true,
  policy: { confirmation: false },
  everyone: { people: 175, noAccount: 0 },
  sites: [{ id: "warehouse-1", people: 46, noAccount: 0 }],
  ...over,
});
const progress = (over: Record<string, unknown> = {}) => ({
  ok: true,
  notice: { id: "notice-1", title: "Safety briefing" },
  acknowledgmentRequired: true,
  total: 46,
  noAccount: 0,
  read: 40,
  confirmed: 34,
  waiting: [{ id: "r1", name: "Somchai Jaidee" }],
  ...over,
});
/** Answers the one-shot reads: the audience numbers and who has confirmed. */
const answerOnce = (answers: { audience?: unknown; progress?: unknown } = {}) =>
  state.once.mockImplementation((name: string) =>
    envelope(
      name === "hr/announcements:audience"
        ? (answers.audience ?? audience())
        : (answers.progress ?? progress()),
    ),
  );
const written = (documentId: string, version: number, more = {}) =>
  envelope({ written: true, documentId, version, ...more });
const calls = (name: string) =>
  state.mutation.mock.calls
    .filter(([called]) => called === `hr/announcements:${name}`)
    .map(([, args]) => args as Record<string, unknown>);
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const chooseFromMenu = async (name: string) => {
  const user = userEvent.setup();
  await user.click(button("Manage Safety briefing"));
  await user.click(screen.getByRole("menuitem", { name }));
};
/** Press Send, then answer the one question with its number of people. */
const sendTo = async (people: number) => {
  fireEvent.click(
    await screen.findByRole("button", { name: `Send to ${people} people` }),
  );
  expect(
    screen.getByText(`Send to ${people} people? It can’t be edited after.`),
  ).toBeVisible();
  fireEvent.click(button("Send"));
};
/** The list, and the one notice a link or a sending opens. */
const showFeed = (items: unknown[] = []) =>
  state.query.mockImplementation(
    (name: string, args: { announcementId?: string }) =>
      envelope(
        name === "hr/announcements:detail"
          ? {
              ok: true,
              ...item({ _id: args.announcementId!, title: "Sent" }, receipt()),
            }
          : feed(items),
      ),
  );
const address = () =>
  window.location.pathname + window.location.search + window.location.hash;
beforeEach(() => {
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/leave");
  state.query.mockReset();
  state.once.mockReset();
  answerOnce();
  state.mutation.mockReset();
  state.access.permissions = ["hr.self.access", "hr.announcements.manage"];
  state.mutation.mockResolvedValue(written("notice-new", 1));
  // The writes these screens may issue; each records its function name.
  for (const ref of [
    hrRefs.markNotification,
    hrRefs.markAllNotifications,
    hrRefs.recordAnnouncementReceipt,
    hrRefs.saveAnnouncementDraft,
    hrRefs.publishAnnouncement,
    hrRefs.scheduleAnnouncement,
    hrRefs.cancelAnnouncementSchedule,
    hrRefs.archiveAnnouncement,
    hrRefs.setAnnouncementPinned,
  ])
    registerTestMutation(ref, (args: unknown) =>
      state.mutation(getFunctionName(ref), args),
    );
  sessionStorage.clear();
});
afterEach(cleanup);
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
  fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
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
  ).toBe("/hr/announcements?notice=x%2Fy");
  expect(
    notificationHref({
      ...base,
      event: "CORRECTION_DECIDED",
      resourceId: "request-1",
    }),
  ).toBe("/hr/requests/request-1");
  expect(
    notificationHref({ ...base, event: "WARNING_ISSUED", resourceId: "x/y" }),
  ).toBe("/hr/profile?view=letters&letter=x%2Fy");
  const about = (event: string, more: object = {}) =>
    notificationHref({ ...base, event, ...more });
  // Every one that tells of something leads to it.
  expect(about("CLOCK_OUT_MISSING", { title: "2026-12-24" })).toBe(
    "/hr/time?day=2026-12-24",
  );
  expect(about("REQUEST_WAITING", { resourceId: "r1" })).toBe("/hr/approvals");
  expect(about("DOCUMENT_EXPIRING", { resourceId: "d1" })).toBe(
    "/hr/profile?view=documents",
  );
  expect(
    about("REQUEST_UPDATED", {
      resourceId: "r1",
      eventKey: "request:r1:2:APPROVED",
    }),
  ).toBe("/hr/requests/r1");
  expect(
    about("REQUEST_UPDATED", {
      resourceId: "l1",
      eventKey: "leave:l1:2:RETURNED",
    }),
  ).toBe("/hr/leave/l1");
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
  expect(screen.queryByText("No news yet")).not.toBeInTheDocument();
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
  expect(screen.getByRole("link", { name: /Safety briefing/ })).toHaveAttribute(
    "href",
    "/hr/announcements?notice=notice-1",
  );
  fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  expect(state.mutation.mock.calls[0]).toEqual([
    "hr/notifications:markOne",
    expect.objectContaining({ notificationId: "notification-1" }),
  ]);
});
it("says what became of a request, and opening it marks it read", async () => {
  state.query.mockReturnValue(
    envelope({
      ok: true,
      items: [
        {
          _id: "notification-2",
          title: "OT-0007",
          createdAt: 1,
          unread: true,
          event: "REQUEST_UPDATED",
          eventKey: "request:r1:2:REJECTED",
          resourceId: "r1",
        },
      ],
      nextCursor: null,
      unreadCount: 1,
      unreadCountComplete: true,
    }),
  );
  renderWithIntl(<HrNotificationsScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("link", { name: /Your request · Refused/ }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  expect(state.mutation.mock.calls[0]).toEqual([
    "hr/notifications:markOne",
    expect.objectContaining({ notificationId: "notification-2" }),
  ]);
});
it("a failed read keeps the notification and shows the write's failure", async () => {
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
  state.mutation.mockRejectedValueOnce(new Error("offline"));
  renderWithIntl(<HrNotificationsScreen />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
  await waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
  // Convex drops the optimistic read with the failed write, leaving the
  // server's unread row (modelled here by the query mock) and its failure.
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.getByRole("img", { name: "Unread" })).toBeVisible();
});

it("opening shows plain text and records one reading, and Confirm is a separate act", async () => {
  state.access.permissions = ["hr.self.access"];
  state.query.mockReturnValue(envelope(feed([mine({}, receipt())])));
  const { container } = renderWithIntl(<HrAnnouncementsScreen />, {
    locale: "en",
  });
  expect(state.query).toHaveBeenCalledWith("hr/announcements:self", {
    limit: 20,
  });
  expect(screen.queryByText(announcement().body)).toBeNull();
  expect(state.mutation).not.toHaveBeenCalled();
  const row = button(/Safety briefing/);
  expect(within(row).getByRole("img", { name: "Unread" })).toBeVisible();
  fireEvent.click(row);
  expect(row).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText(announcement().body)).toBeInTheDocument();
  expect(container.querySelector("script")).toBeNull();
  await waitFor(() => expect(calls("recordReceipt")).toHaveLength(1));
  expect(calls("recordReceipt")[0]).toMatchObject({
    announcementId: "notice-1",
    contentVersion: 2,
    action: "READ",
  });
  fireEvent.click(button("I have read this"));
  await waitFor(() => expect(calls("recordReceipt")).toHaveLength(2));
  expect(calls("recordReceipt")[1]).toMatchObject({
    announcementId: "notice-1",
    contentVersion: 2,
    action: "ACKNOWLEDGE",
  });
  // Somebody without the permission sees neither Write nor who confirmed.
  expect(screen.queryByRole("button", { name: "Write" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Manage/ })).toBeNull();
  expect(state.once).not.toHaveBeenCalled();
});

it("a notice that asks for nothing has no Confirm, and a read one records nothing", () => {
  state.access.permissions = ["hr.self.access"];
  state.query.mockReturnValue(
    envelope(
      feed([mine({ acknowledgmentRequired: false }, receipt({ readAt: 5 }))]),
    ),
  );
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  fireEvent.click(button(/Safety briefing/));
  expect(screen.getByText(announcement().body)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "I have read this" })).toBeNull();
  expect(state.mutation).not.toHaveBeenCalled();
});

it("shows one's own confirmation, and an archived notice stays readable without Confirm", () => {
  state.access.permissions = ["hr.self.access"];
  state.query.mockReturnValue(
    envelope(
      feed([
        mine({}, receipt({ readAt: 5, acknowledgedAt: 6 })),
        mine(
          { _id: "notice-2", title: "Old rules", status: "ARCHIVED" },
          receipt({ readAt: 5 }),
        ),
      ]),
    ),
  );
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  fireEvent.click(button(/Safety briefing/));
  expect(screen.getByRole("status")).toHaveTextContent("You confirmed");
  fireEvent.click(button(/Old rules/));
  expect(screen.getByText(announcement().body)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "I have read this" })).toBeNull();
});

it("keeps the open notice in the address without a history step, and opens a linked notice that is not listed", async () => {
  state.access.permissions = ["hr.self.access"];
  state.query.mockImplementation((name: string) =>
    envelope(
      name === "hr/announcements:detail"
        ? {
            ok: true,
            ...mine({ _id: "notice-9", title: "From a link" }, receipt()),
          }
        : feed([mine({}, receipt({ readAt: 5 }))]),
    ),
  );
  window.history.replaceState(null, "", "/en/hr/announcements?notice=notice-9");
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  expect(button(/From a link/)).toHaveAttribute("aria-expanded", "true");
  await waitFor(() => expect(calls("recordReceipt")).toHaveLength(1));
  const steps = window.history.length;
  fireEvent.click(button(/Safety briefing/));
  expect(address()).toBe("/en/hr/announcements?notice=notice-1");
  fireEvent.click(button(/Safety briefing/));
  expect(address()).toBe("/en/hr/announcements");
  expect(window.history.length).toBe(steps);
});

it("shows who has confirmed when a notice opens, and asks again only when asked", async () => {
  state.query.mockReturnValue(envelope(feed([item()])));
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  expect(state.once).not.toHaveBeenCalled();
  fireEvent.click(button(/^Safety briefing/));
  expect(await screen.findByText("34 of 46 confirmed")).toBeVisible();
  expect(state.once).toHaveBeenCalledExactlyOnceWith(
    "hr/announcements:progress",
    { announcementId: "notice-1" },
  );
  expect(screen.queryByText("Somchai Jaidee")).toBeNull();
  fireEvent.click(button("12 not yet"));
  // Spoken in full, drawn short.
  expect(screen.getByText("Somchai Jaidee")).toBeInTheDocument();
  expect(screen.getByText("Somchai J.")).toBeVisible();
  expect(screen.getByText("and 11 more")).toBeVisible();
});

it("Today's link opens the notice with the names of those who have not confirmed", async () => {
  state.query.mockReturnValue(envelope(feed([item()])));
  window.history.replaceState(
    null,
    "",
    "/en/hr/announcements?notice=notice-1&waiting=1",
  );
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  expect(await screen.findByText("Somchai Jaidee")).toBeInTheDocument();
  fireEvent.click(button(/^Safety briefing/));
  expect(address()).toBe("/en/hr/announcements");
});

it("a failed count says so and is asked again", async () => {
  state.query.mockReturnValue(envelope(feed([item()])));
  state.once.mockRejectedValueOnce(new Error("offline"));
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  fireEvent.click(button(/^Safety briefing/));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The count did not load",
  );
  fireEvent.click(button("Try again"));
  expect(await screen.findByText("34 of 46 confirmed")).toBeVisible();
});

it("without active notice rules Write is off and links to them, and a draft cannot be sent", async () => {
  state.access.permissions.push("hr.rules.manage");
  state.query.mockReturnValue(envelope(feed([draft()], false)));
  answerOnce({ audience: audience({ policy: null, everyone: null }) });
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  expect(button("Write")).toBeDisabled();
  expect(
    screen.getByText("The notice rules are not switched on"),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute(
    "href",
    "/hr/settings?section=notices",
  );
  fireEvent.click(button(/^Safety briefing/));
  expect(
    await screen.findByText("The notice rules are not switched on"),
  ).toBeVisible();
  expect(button("Send to 46 people")).toBeDisabled();
  // Its text can still be kept.
  type("Message", "Office will close.");
  fireEvent.click(button("Save draft"));
  await waitFor(() => expect(calls("saveDraft")).toHaveLength(1));
  expect(calls("publish")).toHaveLength(0);
});

it("writes to everybody, asks once with the number, saves, sends, and shows the sent notice", async () => {
  showFeed();
  state.mutation
    .mockResolvedValueOnce(written("notice-new", 1))
    .mockResolvedValueOnce(written("notice-new", 2, { recipientCount: 175 }));
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  fireEvent.click(button("Write"));
  expect(screen.getByText("Add a title and a message first")).toBeVisible();
  type("Title", "Holiday notice");
  type("Message", "Office will close.");
  await screen.findByRole("button", { name: "Everyone 175", pressed: true });
  fireEvent.click(
    screen.getByRole("switch", { name: "Ask people to confirm" }),
  );
  await sendTo(175);
  await waitFor(() => expect(calls("publish")).toHaveLength(1));
  expect(calls("saveDraft")).toHaveLength(1);
  expect(calls("saveDraft")[0]).toMatchObject({
    expectedVersion: 0,
    title: "Holiday notice",
    body: "Office will close.",
    audience: { mode: "ORGANIZATION", warehouseIds: [] },
    acknowledgmentRequired: true,
    pinned: false,
  });
  expect(calls("publish")[0]).toMatchObject({
    announcementId: "notice-new",
    expectedVersion: 1,
  });
  expect(await screen.findByText("Sent to 175 people")).toBeVisible();
  expect(window.location.search).toBe("?notice=notice-new");
});

it("the rules decide: no Everyone for a workplace-only policy, and a required confirmation is on and locked", async () => {
  state.query.mockReturnValue(envelope(feed()));
  answerOnce({
    audience: audience({ policy: { confirmation: true }, everyone: null }),
  });
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  fireEvent.click(button("Write"));
  // The only workplace is chosen already.
  await screen.findByRole("button", { name: "Factory 46", pressed: true });
  expect(screen.queryByRole("button", { name: /Everyone/ })).toBeNull();
  const confirm = screen.getByRole("switch", { name: "Ask people to confirm" });
  expect(confirm).toBeChecked();
  expect(confirm).toBeDisabled();
  fireEvent.click(button("Factory 46"));
  type("Title", "A");
  type("Message", "B");
  expect(screen.getByText("Choose who gets it")).toBeVisible();
  expect(button("Send")).toBeDisabled();
});

it("a refused sending leaves the saved draft and says so, and sending again does not save again", async () => {
  showFeed();
  state.mutation
    .mockResolvedValueOnce(written("notice-new", 1))
    .mockResolvedValueOnce(
      envelope({ written: false, error: { code: "POLICY_NOT_ACTIVE" } }),
    )
    .mockResolvedValueOnce(written("notice-new", 2, { recipientCount: 175 }));
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  fireEvent.click(button("Write"));
  type("Title", "Holiday notice");
  type("Message", "Office will close.");
  await sendTo(175);
  expect(
    await screen.findByText("Not sent. It is kept as a draft."),
  ).toBeVisible();
  expect(screen.getByLabelText("Title")).toHaveValue("Holiday notice");
  await sendTo(175);
  await waitFor(() => expect(calls("publish")).toHaveLength(2));
  expect(calls("saveDraft")).toHaveLength(1);
  expect(await screen.findByText("Sent to 175 people")).toBeVisible();
});

it("correcting a sent notice starts a new draft that names the original", async () => {
  state.query.mockReturnValue(envelope(feed([item()])));
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  await chooseFromMenu("Write a correction");
  type("Title", "Updated safety briefing");
  fireEvent.click(button("Save draft"));
  await waitFor(() => expect(calls("saveDraft")).toHaveLength(1));
  expect(calls("saveDraft")[0]).toMatchObject({
    replacesId: "notice-1",
    expectedVersion: 0,
    title: "Updated safety briefing",
  });
  expect(calls("saveDraft")[0]).not.toHaveProperty("announcementId");
});

it("an edited correction keeps its original link, and sending uses the newly saved version", async () => {
  state.query.mockReturnValue(
    envelope(feed([draft({ replacesId: "previous-notice" })])),
  );
  state.mutation
    .mockResolvedValueOnce(written("notice-1", 4))
    .mockResolvedValueOnce(written("notice-1", 5, { recipientCount: 46 }));
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  fireEvent.click(button(/^Safety briefing/));
  type("Message", "Please read the updated instructions.");
  await sendTo(46);
  await waitFor(() => expect(calls("publish")).toHaveLength(1));
  expect(calls("saveDraft")).toEqual([
    expect.objectContaining({
      announcementId: "notice-1",
      replacesId: "previous-notice",
      expectedVersion: 3,
    }),
  ]);
  expect(calls("publish")[0]).toMatchObject({
    announcementId: "notice-1",
    expectedVersion: 4,
  });
});

it("retries an uncertain sending verbatim and closes only after confirmation", async () => {
  state.query.mockReturnValue(envelope(feed([draft()])));
  state.mutation
    .mockRejectedValueOnce(new Error("connection lost"))
    .mockResolvedValueOnce(written("notice-1", 4, { recipientCount: 46 }));
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  fireEvent.click(button(/^Safety briefing/));
  await sendTo(46);
  await screen.findByTestId("hr-write-uncertain");
  expect(screen.getByLabelText("Title")).toBeDisabled();
  fireEvent.click(button("Try again safely"));
  await waitFor(() => expect(calls("publish")).toHaveLength(2));
  expect(calls("publish")[1]).toEqual(calls("publish")[0]);
  expect(await screen.findByText("Sent to 46 people")).toBeVisible();
  expect(screen.queryByLabelText("Title")).toBeNull();
});

it("guards a sending in flight but allows leaving after an uncertain answer, keeping the retry", async () => {
  state.query.mockReturnValue(envelope(feed([draft()])));
  let reject: ((reason: Error) => void) | undefined;
  state.mutation.mockReturnValueOnce(
    new Promise((_resolve, refuse) => {
      reject = refuse;
    }),
  );
  renderWithIntl(
    <NavigationGuardProvider>
      <HrAnnouncementsScreen />
    </NavigationGuardProvider>,
    { locale: "en" },
  );
  fireEvent.click(button(/^Safety briefing/));
  await sendTo(46);
  await waitFor(() => expect(calls("publish")).toHaveLength(1));
  const navigate = vi.fn();
  act(() => guardedNavigate(navigate));
  expect(navigate).not.toHaveBeenCalled();
  expect(await screen.findByTestId("navigation-guard-pending")).toBeVisible();
  fireEvent.click(button("Keep editing"));
  await act(async () => {
    reject?.(new Error("connection lost"));
  });
  await screen.findByTestId("hr-write-uncertain");
  expect(screen.getByLabelText("Title")).toBeDisabled();
  act(() => guardedNavigate(navigate));
  act(() => {
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  });
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(button("Try again safely")).toBeEnabled();
});

it("plans a saved draft with Bangkok calendar inputs, without browser conversion", async () => {
  state.query.mockReturnValue(envelope(feed([draft()])));
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  await chooseFromMenu("Send later");
  const dialog = await screen.findByRole("dialog");
  expect(
    within(dialog).getByRole("button", { name: "Set the time" }),
  ).toBeDisabled();
  type("Date", "2026-11-03");
  type("Time", "08:45");
  state.mutation.mockResolvedValueOnce(written("notice-1", 4));
  fireEvent.click(button("Set the time"));
  await waitFor(() => expect(calls("schedule")).toHaveLength(1));
  expect(calls("schedule")[0]).toMatchObject({
    announcementId: "notice-1",
    expectedVersion: 3,
    publishDate: "2026-11-03",
    publishTime: "08:45",
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("guards a pending plan and retries the exact uncertain command before closing", async () => {
  state.query.mockReturnValue(envelope(feed([draft()])));
  let reject: ((reason: Error) => void) | undefined;
  state.mutation
    .mockReturnValueOnce(
      new Promise((_resolve, refuse) => {
        reject = refuse;
      }),
    )
    .mockResolvedValueOnce(written("notice-1", 4));
  renderWithIntl(
    <NavigationGuardProvider>
      <HrAnnouncementsScreen />
    </NavigationGuardProvider>,
    { locale: "en" },
  );
  await chooseFromMenu("Send later");
  await screen.findByRole("dialog");
  type("Date", "2026-11-03");
  fireEvent.click(button("Set the time"));
  await waitFor(() => expect(calls("schedule")).toHaveLength(1));
  const navigate = vi.fn();
  act(() => guardedNavigate(navigate));
  expect(navigate).not.toHaveBeenCalled();
  expect(await screen.findByTestId("navigation-guard-pending")).toBeVisible();
  fireEvent.click(button("Keep editing"));
  await act(async () => {
    reject?.(new Error("connection lost"));
  });
  await screen.findByTestId("hr-write-uncertain");
  expect(screen.getByLabelText("Date")).toBeDisabled();
  fireEvent.click(button("Try again safely"));
  await waitFor(() => expect(calls("schedule")).toHaveLength(2));
  expect(calls("schedule")[1]).toEqual(calls("schedule")[0]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("a planned notice that did not go out says why and returns to draft", async () => {
  state.query.mockReturnValue(
    envelope(
      feed([
        item({
          status: "SCHEDULED",
          version: 6,
          publishedVersion: undefined,
          publishedAt: undefined,
          publishAt: Date.UTC(2026, 10, 3, 1, 45),
          scheduleError: "POLICY_NOT_ACTIVE",
          scheduleFailedAt: Date.UTC(2026, 10, 3, 1, 46),
        }),
      ]),
    ),
  );
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  const user = userEvent.setup();
  await user.click(button("Manage Safety briefing"));
  // It can be neither edited nor asked about before it returns to a draft.
  expect(screen.getAllByRole("menuitem").map((one) => one.textContent)).toEqual(
    ["Cancel sending"],
  );
  await user.keyboard("{Escape}");
  fireEvent.click(button(/^Safety briefing/));
  expect(screen.getByText("It was not sent on time")).toBeVisible();
  expect(state.once).not.toHaveBeenCalled();
  fireEvent.click(button("Back to draft"));
  await waitFor(() => expect(calls("cancelSchedule")).toHaveLength(1));
  expect(calls("cancelSchedule")[0]).toMatchObject({
    announcementId: "notice-1",
    expectedVersion: 6,
  });
});

it("pins at once from the menu, and archiving asks first", async () => {
  state.query.mockReturnValue(envelope(feed([item()])));
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  await chooseFromMenu("Pin");
  await waitFor(() => expect(calls("setPinned")).toHaveLength(1));
  expect(calls("setPinned")[0]).toMatchObject({
    announcementId: "notice-1",
    expectedVersion: 5,
    pinned: true,
  });
  await chooseFromMenu("Archive");
  await screen.findByText("Archive this notice?");
  expect(calls("archive")).toHaveLength(0);
  fireEvent.click(button("Archive"));
  await waitFor(() => expect(calls("archive")).toHaveLength(1));
  expect(calls("archive")[0]).toMatchObject({
    announcementId: "notice-1",
    expectedVersion: 5,
  });
});

it.each(["native", "header"] as const)(
  "%s Back leaves Write first and then the page",
  async (method) => {
    state.query.mockReturnValue(envelope(feed()));
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/th/hr/today?q=kept#origin",
    );
    const stop = trackAppHistory();
    try {
      window.history.pushState({}, "", "/en/hr/announcements?kept=yes#list");
      renderWithIntl(
        <NavigationGuardProvider>
          <HrAnnouncementsScreen />
        </NavigationGuardProvider>,
        { locale: "en" },
      );
      fireEvent.click(button("Write"));
      expect(screen.getByLabelText("Title")).toBeInTheDocument();
      await act(async () => {
        if (method === "native") window.history.back();
        else fireEvent.click(button("Back"));
      });
      await waitFor(() => expect(screen.queryByLabelText("Title")).toBeNull());
      expect(address()).toBe("/en/hr/announcements?kept=yes#list");
      await act(async () => {
        window.history.back();
      });
      await waitFor(() => expect(address()).toBe("/th/hr/today?q=kept#origin"));
    } finally {
      stop();
    }
  },
);

it("Back from unsaved text asks, and Save keeps it as a draft", async () => {
  state.query.mockReturnValue(envelope(feed()));
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/hr/announcements?kept=yes#list",
  );
  const stop = trackAppHistory();
  try {
    renderWithIntl(
      <NavigationGuardProvider>
        <HrAnnouncementsScreen />
      </NavigationGuardProvider>,
      { locale: "en" },
    );
    fireEvent.click(button("Write"));
    type("Title", "Unsent safety notice");
    type("Message", "Wear a helmet.");
    await screen.findByRole("button", { name: "Send to 175 people" });
    await act(async () => {
      window.history.back();
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Keep editing" }),
    );
    expect(screen.getByLabelText("Title")).toHaveValue("Unsent safety notice");
    await act(async () => {
      window.history.back();
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(calls("saveDraft")).toHaveLength(1));
    expect(calls("saveDraft")[0]).toMatchObject({
      title: "Unsent safety notice",
      body: "Wear a helmet.",
    });
    expect(calls("publish")).toHaveLength(0);
    await waitFor(() => expect(screen.queryByLabelText("Title")).toBeNull());
    expect(address()).toBe("/en/hr/announcements?kept=yes#list");
  } finally {
    stop();
  }
});

it("Back from everybody who got the notice returns to the open notice", async () => {
  state.query.mockImplementation((name: string) =>
    name === "hr/announcements:receipts"
      ? envelope({ ok: true, items: [], nextCursor: null })
      : envelope(feed([item()])),
  );
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/hr/announcements?notice=notice-1",
  );
  const stop = trackAppHistory();
  try {
    renderWithIntl(
      <NavigationGuardProvider>
        <HrAnnouncementsScreen />
      </NavigationGuardProvider>,
      { locale: "en" },
    );
    await chooseFromMenu("See everybody");
    expect(await screen.findByRole("dialog")).toBeVisible();
    await act(async () => {
      window.history.back();
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText(announcement().body)).toBeVisible();
    expect(address()).toBe("/en/hr/announcements?notice=notice-1");
  } finally {
    stop();
  }
});

it("removes a closed workplace from a draft", async () => {
  state.query.mockReturnValue(
    envelope(
      feed([
        draft({
          audience: {
            mode: "SITES",
            warehouseIds: ["warehouse-1", "closed-id"],
          },
        }),
      ]),
    ),
  );
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  fireEvent.click(button(/^Safety briefing/));
  fireEvent.click(button(/Unavailable workplace/));
  fireEvent.click(button("Save draft"));
  await waitFor(() => expect(calls("saveDraft")).toHaveLength(1));
  expect(calls("saveDraft")[0]).toMatchObject({
    audience: { mode: "SITES", warehouseIds: ["warehouse-1"] },
  });
});

it.each([HrAnnouncementsScreen, HrNotificationsScreen])(
  "keeps paging focus through a delayed People page",
  (Screen) => {
    const page = {
      ok: true,
      items: [],
      unreadCount: 0,
      unreadCountComplete: true,
      nextCursor: "page-two",
      gate: null,
    };
    let loaded = false;
    state.query.mockImplementation((_name, args) =>
      args.cursor && !loaded
        ? undefined
        : envelope({
            ...page,
            nextCursor: args.cursor ? null : page.nextCursor,
          }),
    );
    const view = renderWithIntl(<Screen />, {
      locale: "en",
      preserveProviders: true,
    });
    const next = screen.getByRole("button", { name: "Next page" });
    act(() => next.focus());
    fireEvent.click(next);
    expect(next).toHaveFocus();
    expect(next).toHaveAttribute("aria-disabled", "true");
    loaded = true;
    view.rerender(<Screen />);
    // The last page: focus moves from the unavailable Next to Previous.
    expect(screen.getByRole("button", { name: "Previous page" })).toHaveFocus();
    expect(screen.getByText("Page 2")).toHaveAttribute("aria-live", "polite");
    fireEvent.click(next);
    expect(screen.getByText("Page 2")).toBeInTheDocument();
    expect(next).toBeDisabled();
  },
);

it.each([
  ["en", "Worker One · Thu, 8 Oct 2026"],
  ["th", "Worker One · พฤหัส 8 ต.ค. 2569"],
] as const)(
  "notifies a reviewer with no linked employee in %s and opens the authorized correction day",
  async (locale, name) => {
    state.access.permissions = ["hr.team.review"];
    state.query.mockImplementation((name: string) =>
      name === "hr/review:correctionAlertsPage"
        ? envelope({
            ok: true,
            status: "ready",
            page: [
              {
                id: "c1",
                employeeId: "e1",
                employeeName: "Worker One",
                businessDate: "2026-10-08",
              },
            ],
            scanned: 1,
            isDone: true,
            continueCursor: "",
          })
        : undefined,
    );
    renderWithIntl(<HrNotificationsScreen />, { locale });
    const link = await screen.findByRole("link", { name });
    expect(link).toHaveAttribute(
      "href",
      "/hr/review?employee=e1&date=2026-10-08",
    );
    expect(state.mutation).not.toHaveBeenCalled();
  },
);

it("counts only who can open the app before sending, and says who cannot", async () => {
  showFeed();
  answerOnce({
    audience: audience({
      everyone: { people: 170, noAccount: 5 },
      sites: [{ id: "warehouse-1", people: 0, noAccount: 3 }],
    }),
  });
  renderWithIntl(<HrAnnouncementsScreen />, { locale: "en" });
  fireEvent.click(button("Write"));
  type("Title", "Fire drill");
  type("Message", "Meet at the gate.");
  await screen.findByRole("button", { name: "Everyone 170", pressed: true });
  expect(button("Send to 170 people")).toBeEnabled();
  expect(
    screen.getByText("5 more people cannot open the app yet"),
  ).toBeVisible();
  fireEvent.click(button("Factory 0"));
  expect(screen.getByText("Nobody there can open the app yet")).toBeVisible();
  expect(button("Send")).toBeDisabled();
});
