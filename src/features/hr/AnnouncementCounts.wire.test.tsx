import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";

vi.unmock("convex/react");
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: ["hr.self.access", "hr.admin.manage"],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    identityKey: "org:wire-user",
    sites: [{ id: "warehouse-1", code: "WH-1", name: "Factory" }],
  }),
  useHrCan: () => true,
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/hr/announcements/manage",
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
import { HrAnnouncementManageScreen } from "./AnnouncementManageScreen";

type Operation =
  | { type: "Add"; queryId: number; udfPath: string; args: object[] }
  | { type: "Remove"; queryId: number };

/** A synthetic Convex sync transport: answers only when the test says so. */
class QuerySocket {
  static connection: QuerySocket;
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (message: { data: string }) => void;
  operations: Operation[] = [];
  private requestedVersion = 0;
  private appliedVersion = { querySet: 0, identity: 0, ts: "AAAAAAAAAAA=" };

  constructor() {
    QuerySocket.connection = this;
  }
  send(data: string) {
    const message = JSON.parse(data);
    if (message.type === "ModifyQuerySet") {
      this.operations.push(...message.modifications);
      this.requestedVersion = message.newVersion;
    }
  }
  close() {
    this.onclose?.();
  }
  /** Answer the given operations, failing those `fail` selects. */
  respond(
    operations: Operation[],
    value: (operation: Operation & { type: "Add" }) => unknown,
    fail: (operation: Operation & { type: "Add" }) => boolean = () => false,
  ) {
    const endVersion = {
      ...this.appliedVersion,
      querySet: this.requestedVersion,
    };
    this.onmessage?.({
      data: JSON.stringify({
        type: "Transition",
        startVersion: this.appliedVersion,
        endVersion,
        modifications: operations.map((operation) =>
          operation.type === "Remove"
            ? { type: "QueryRemoved", queryId: operation.queryId }
            : fail(operation)
              ? {
                  type: "QueryFailed",
                  queryId: operation.queryId,
                  errorMessage: "Server Error",
                  logLines: [],
                  journal: null,
                }
              : {
                  type: "QueryUpdated",
                  queryId: operation.queryId,
                  value: value(operation),
                  logLines: [],
                  journal: null,
                },
        ),
      }),
    });
    this.appliedVersion = endVersion;
  }
}

const envelope = (value: unknown) => ({
  ok: true,
  requestId: "wire-request",
  value,
});
const notice = {
  _id: "notice-1",
  title: "Safety briefing",
  body: "Synthetic body",
  status: "PUBLISHED",
  version: 2,
  publishedVersion: 2,
  publishedAt: Date.UTC(2026, 9, 12, 4),
  pinned: false,
  acknowledgmentRequired: true,
  audience: { mode: "SITES", warehouseIds: ["warehouse-1"] },
};
const answer = (operation: { udfPath: string }) =>
  operation.udfPath === "hr/announcements:manage"
    ? envelope({ ok: true, items: [notice], nextCursor: null, policy: null })
    : envelope({
        ok: true,
        items: [
          {
            announcementId: "notice-1",
            status: "COUNTED",
            recipientCount: 3,
            acknowledged: 1,
            pending: 2,
            remindable: true,
            remindedByYouOn: null,
            remindedByYouSent: null,
          },
        ],
      });
const isCounts = (operation: { udfPath: string }) =>
  operation.udfPath === "hr/announcementFollowUp:acknowledgmentCounts";

let client: ConvexReactClient | undefined;
afterEach(async () => {
  cleanup();
  await client?.close();
  client = undefined;
  vi.restoreAllMocks();
});

it("a single Try again after a failed counts read subscribes afresh instead of reusing the cached error", () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  client = new ConvexReactClient("https://hr-test.convex.cloud", {
    webSocketConstructor: QuerySocket as unknown as typeof WebSocket,
    unsavedChangesWarning: false,
  });
  renderWithIntl(
    <ConvexProvider client={client}>
      <HrAnnouncementManageScreen />
    </ConvexProvider>,
    { locale: "en" },
  );
  const socket = QuerySocket.connection;
  act(() => socket.onopen?.());
  act(() => socket.respond(socket.operations.splice(0), answer));
  expect(screen.getByText("Safety briefing")).toBeInTheDocument();
  // The counts subscription fails on the server.
  const first = socket.operations.splice(0);
  expect(first).toEqual([
    expect.objectContaining({
      type: "Add",
      udfPath: "hr/announcementFollowUp:acknowledgmentCounts",
      args: [{ announcementIds: ["notice-1"] }],
    }),
  ]);
  act(() => socket.respond(first, answer, isCounts));
  expect(screen.getByTestId("announcement-counts-failed")).toBeInTheDocument();
  expect(screen.getByText("Safety briefing")).toBeInTheDocument();

  // One click, before the server has acknowledged removing the failed query.
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.queryByTestId("announcement-counts-failed")).toBeNull();
  expect(screen.getByTestId("announcement-counts-status")).toHaveTextContent(
    "Loading acknowledgment counts…",
  );
  const retry = socket.operations.splice(0);
  const added = retry.filter((operation) => operation.type === "Add");
  expect(added).toEqual([
    expect.objectContaining({
      udfPath: "hr/announcementFollowUp:acknowledgmentCounts",
      args: [{ announcementIds: ["notice-1"], attempt: 1 }],
    }),
  ]);
  act(() => socket.respond(retry, answer));
  expect(screen.getByText("Acknowledged 1/3")).toBeInTheDocument();
  expect(screen.getByTestId("announcement-counts-status")).toHaveTextContent(
    "Acknowledgment counts loaded.",
  );
});
