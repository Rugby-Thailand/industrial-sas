import { act } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { vi } from "vitest";

import type {
  ElsewhereItem,
  InboxItem,
  ItemOf,
  Outcome,
} from "@/features/hr/approvals/items";

import { registerTestMutation } from "./convex-mutation";
import { renderWithIntl } from "./intl-render";

/**
 * A small server for the approvals page: a live list from which a decision
 * takes its row, with versions, refusals and what somebody else decided.
 * Import this file before the screen under test.
 */
const bridge = vi.hoisted(() => ({
  version: 0,
  listeners: new Set<() => void>(),
  query: (_name: string, _args: unknown): unknown => undefined,
  access: {} as Record<string, unknown>,
}));

vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  const { useSyncExternalStore: useStore } = await import("react");
  const { getTestMutation } = await import("./convex-mutation");
  const kept = new Map<string, unknown>();
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) => {
      const version = useStore(
        (listener) => {
          bridge.listeners.add(listener);
          return () => bridge.listeners.delete(listener);
        },
        () => bridge.version,
      );
      if (args === "skip") return undefined;
      const key = `${version} ${name(reference)} ${JSON.stringify(args)}`;
      if (!kept.has(key)) kept.set(key, bridge.query(name(reference), args));
      return kept.get(key);
    },
    useMutation: getTestMutation,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => bridge.access,
  useHrCan: (code: string) =>
    (bridge.access.permissions as string[]).includes(code),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/i18n/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn() };
  return {
    Link: (props: ComponentProps<"a">) => <a {...props} />,
    useRouter: () => router,
    usePathname: () => "/hr/approvals",
  };
});

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { ApprovalsScreen } from "@/features/hr/approvals/ApprovalsScreen";
import { HrLeaveReviewScreen } from "@/features/hr/approvals/LeaveReview";
import { hrRefs } from "@/lib/convex/hrApi";

type Reference = Parameters<typeof getFunctionName>[0];
type Args = Record<string, unknown>;

export const TODAY = "2026-12-23";
/** 10:00 on that day in Bangkok. */
export const NOW = Date.parse("2026-12-23T03:00:00Z");
export const at = (date: string, time: string) =>
  Date.parse(`${date}T${time}:00+07:00`);
const HOUR = 3_600_000;

/* Rows. Ids are branded in the app and plain text here. */
const row = <Item extends InboxItem>(value: unknown) => value as Item;
const person = (displayName: string) => ({
  id: `e-${displayName}`,
  code: "E001",
  displayName,
});
type Over = Readonly<Record<string, unknown>>;

export const request = (
  id: string,
  name: string,
  details: Over & { readonly kind: string },
  over: Over = {},
) =>
  row<ItemOf<"REQUEST">>({
    source: "REQUEST",
    id,
    number: `RQ-${id}`,
    kind: details.kind,
    status: "PENDING",
    employee: person(name),
    fromDate: "2026-12-26",
    toDate: "2026-12-26",
    reason: "Big order",
    currentStep: 0,
    stepCount: 1,
    submittedAt: NOW - HOUR,
    version: 1,
    purpose: "DECISION",
    standsInFor: null,
    details,
    colleague: null,
    agrees: false,
    shift: null,
    overtime: null,
    lines: [],
    approvedBy: null,
    attachments: [],
    ...over,
  });
export const overtime = (id: string, name: string, over: Over = {}) =>
  request(
    id,
    name,
    {
      kind: "OVERTIME",
      date: "2026-12-26",
      intervals: [{ startTime: "17:00", endTime: "20:00" }],
    },
    {
      overtime: {
        weekFrom: "2026-12-21",
        askedMinutes: 180,
        approvedMinutes: 360,
        limitMinutes: 2160,
      },
      ...over,
    },
  );
export const expense = (id: string, name: string, over: Over = {}) =>
  request(
    id,
    name,
    { kind: "EXPENSE", title: "Trip to Rayong", totalSatang: 123_450 },
    {
      lines: [
        {
          name: "ค่าน้ำมัน",
          nameEn: "Fuel",
          description: null,
          amountSatang: 100_000,
        },
        {
          name: "ทางด่วน",
          nameEn: "Toll",
          description: "Motorway 7",
          amountSatang: 23_450,
        },
      ],
      attachments: [
        { id: "f1", fileName: "fuel.jpg", contentType: "image/jpeg", size: 9 },
      ],
      ...over,
    },
  );
export const leave = (id: string, name: string, over: Over = {}) =>
  row<ItemOf<"LEAVE">>({
    source: "LEAVE",
    id,
    version: 1,
    submittedAt: NOW - HOUR,
    employee: person(name),
    reason: "Family trip",
    type: "ANNUAL",
    fromDate: "2026-12-28",
    toDate: "2026-12-30",
    dates: ["2026-12-28", "2026-12-29", "2026-12-30"],
    days: 3,
    left: 4.5,
    partial: null,
    purpose: "DECISION",
    hasSteps: false,
    currentStep: 0,
    stepCount: 1,
    approvedBy: null,
    canDecline: true,
    standsInFor: null,
    attachments: [],
    ...over,
  });
export const correction = (id: string, name: string, over: Over = {}) =>
  row<ItemOf<"CORRECTION">>({
    source: "CORRECTION",
    id,
    version: 1,
    submittedAt: NOW - HOUR,
    employee: person(name),
    reason: "Forgot to clock out",
    businessDate: "2026-12-22",
    proposed: {
      startAt: at("2026-12-22", "08:00"),
      endAt: at("2026-12-22", "17:30"),
    },
    clocked: { startAt: at("2026-12-22", "08:00"), endAt: null },
    planned: {
      startAt: at("2026-12-22", "08:00"),
      endAt: at("2026-12-22", "17:00"),
    },
    standsInFor: null,
    ...over,
  });
export const accessChange = (id: string, over: Over = {}) =>
  row<ItemOf<"ACCESS">>({
    source: "ACCESS",
    id,
    submittedAt: NOW - HOUR,
    kind: "ROLE_ASSIGNMENT",
    role: { key: "PAYROLL_OFFICER", name: "Payroll Officer", seeded: true },
    targetName: "Nok Dee",
    requestedByName: "Wipa Jai",
    expiresAt: NOW + 5 * HOUR,
    addedCodes: ["hr.payroll.manage"],
    blockedBy: null,
    ...over,
  });

export class ApprovalsServer {
  items: readonly InboxItem[] = [];
  elsewhere: readonly ElsewhereItem[] = [];
  /** What the list says instead of its rows, such as a refusal. */
  page: unknown;
  readonly outcomes = new Map<string, Outcome>();
  /** What the page of one leave request says besides its row, by its ID. */
  readonly leaves = new Map<string, object>();
  /** Why the next command for a row is not carried out. */
  readonly refusals = new Map<string, string>();
  /** Files the server refuses, or fails, to make a link for. */
  readonly closedFiles = new Map<string, "REFUSED" | "BROKEN">();
  people = [
    { userId: "u-ann", displayName: "Ann Wong" },
    { userId: "u-boon", displayName: "Boon Sak" },
  ];
  given: unknown[] = [];
  received: unknown[] = [];
  readonly calls: { readonly command: string; readonly args: Args }[] = [];

  constructor() {
    const decides = (
      command: string,
      reference: Reference,
      idOf: (args: Args) => unknown,
    ) =>
      this.accept(command, reference, (args) => {
        const id = String(idOf(args));
        const code = this.refusals.get(id);
        if (code !== undefined) {
          this.refusals.delete(id);
          return { written: false, error: { code } };
        }
        this.items = this.items.filter((item) => item.id !== id);
        this.elsewhere = this.elsewhere.filter((item) => item.id !== id);
        return { written: true };
      });
    decides("request", hrRefs.decideRequest, (args) => args.id);
    decides(
      "cancellation",
      hrRefs.decideRequestCancellation,
      (args) => args.id,
    );
    decides("leave", hrRefs.decideLeave, (args) => args.leaveRequestId);
    decides("leaveStep", hrRefs.decideLeaveStep, (args) => args.leaveRequestId);
    decides("correction", hrRefs.decideCorrection, (args) => args.correctionId);
    decides("giveBack", hrRefs.adjustLeave, (args) => args.leaveRequestId);
    decides("move", hrRefs.reassignRequest, (args) => args.id);
    this.accept("access", hrRefs.decideAccessChange, (args) => {
      const code = this.refusals.get(String(args.approvalId));
      if (code !== undefined) return { ok: false, code };
      this.items = this.items.filter((item) => item.id !== args.approvalId);
      return { ok: true };
    });
    for (const reference of [
      hrRefs.openRequestAttachment,
      hrRefs.openLeaveAttachment,
    ])
      registerTestMutation(reference, async (args: Args) => {
        const closed = this.closedFiles.get(String(args.attachmentId));
        if (closed === "BROKEN") throw new Error("No answer");
        return {
          ok: true,
          value:
            closed === "REFUSED"
              ? { written: false, error: { code: "NOT_FOUND" } }
              : {
                  written: true,
                  url: `https://files.test/${args.attachmentId}`,
                },
        };
      });
    this.accept("standIn", hrRefs.createStandIn, (args) => {
      this.given.push({
        id: "d1",
        name: this.people.find((row) => row.userId === args.delegateUserId)
          ?.displayName,
        fromDate: args.fromDate,
        toDate: args.toDate,
        kinds: null,
      });
      return { written: true };
    });
    this.accept("endStandIn", hrRefs.endStandIn, () => {
      this.given = [];
      return { written: true };
    });
  }
  accept(
    command: string,
    reference: Reference,
    answer: (args: Args) => unknown,
  ) {
    registerTestMutation(reference, async (args: Args) => {
      this.calls.push({ command, args });
      const value = await answer(args);
      this.#changed();
      return { ok: true, value };
    });
  }
  /** Commands sent so far, without the id each gets. */
  sent() {
    return this.calls.map(({ command, args }) => {
      const { requestId: _, ...rest } = args;
      return [command, rest];
    });
  }
  /** Something happened that this page did not do. */
  async publish(change: () => void) {
    await act(async () => {
      change();
      this.#changed();
    });
  }
  #changed() {
    bridge.version += 1;
    for (const listener of bridge.listeners) listener();
  }
  readonly query = (name: string, args: unknown): unknown => {
    const paged = (rows: readonly unknown[]) => ({
      ok: true,
      status: "ready",
      page: rows,
      isDone: true,
      continueCursor: "",
      scanned: rows.length,
    });
    const answers: Record<string, () => unknown> = {
      [getFunctionName(hrRefs.inboxPage)]: () => this.page ?? paged(this.items),
      [getFunctionName(hrRefs.inboxElsewhere)]: () => ({
        ok: true,
        items: this.elsewhere,
        complete: true,
      }),
      [getFunctionName(hrRefs.inboxOutcome)]: () =>
        this.outcomes.get((args as { readonly id: string }).id) ?? {
          ok: false,
          code: "NOT_FOUND",
        },
      [getFunctionName(hrRefs.ownStandIns)]: () => ({
        ok: true,
        given: [...this.given],
        received: [...this.received],
      }),
      [getFunctionName(hrRefs.leaveReview)]: () => {
        const { id } = args as { readonly id: string };
        const found = this.leaves.get(id);
        return found === undefined
          ? { ok: false, code: "NOT_FOUND" }
          : {
              ok: true,
              today: TODAY,
              timezone: "Asia/Bangkok",
              employee: person("Mali Suk"),
              waiting: this.items.find((item) => item.id === id) ?? null,
              conflict: null,
              canGiveBack: false,
              ...found,
            };
      },
      [getFunctionName(hrRefs.standInChoices)]: () => paged(this.people),
    };
    const value = answers[name]?.();
    return value === undefined
      ? undefined
      : { ok: true, requestId: "query", value };
  };
}

let actor = 0;
export const REVIEWER = ["hr.self.access", "hr.team.review"];
/** A new server and a new signed-in person; a team's reviewer by default. */
export function startApprovals(permissions: readonly string[] = REVIEWER) {
  const server = new ApprovalsServer();
  bridge.query = server.query;
  bridge.version += 1;
  bridge.access = {
    status: "READY",
    permissions,
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: TODAY,
    identityKey: `org-a:user-${++actor}`,
    sites: [],
    sitesComplete: true,
  };
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/th/hr/approvals");
  return server;
}

export const openApprovals = (locale: "en" | "th" = "en") =>
  renderWithIntl(
    <NavigationGuardProvider>
      <ApprovalsScreen />
    </NavigationGuardProvider>,
    {
      locale,
      hrWorkflow: "approvals",
      workspace: false,
      preserveProviders: true,
    },
  );

export const openLeaveReview = (id: string, locale: "en" | "th" = "en") =>
  renderWithIntl(
    <NavigationGuardProvider>
      <HrLeaveReviewScreen requestId={id} />
    </NavigationGuardProvider>,
    {
      locale,
      hrWorkflow: "approvals",
      workspace: false,
      preserveProviders: true,
    },
  );

/** Time passes, and what waited for it happens. */
export const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
