import { act } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useSyncExternalStore, type ComponentProps, type FC } from "react";
import { vi } from "vitest";

import type {
  Assignment,
  CellLock,
  DayPlanView,
  RosterCell,
  ShiftRow,
} from "@/features/hr/shifts/types";

import { registerTestMutation } from "./convex-mutation";
import { renderWithIntl } from "./intl-render";

/**
 * A small roster server for the shift screens: it answers a range of days,
 * takes one month and one shift per command, and gives each day it changes a
 * new revision. Import this file before the screen under test.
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
function useLocation() {
  return useSyncExternalStore(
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
}
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(useLocation()),
}));
vi.mock("@/i18n/navigation", () => {
  const navigate = (href: string, mode: "pushState" | "replaceState") => {
    window.history[mode]({}, "", `/en${href}`);
    window.dispatchEvent(new Event("app-query-state"));
  };
  const router = {
    push: (href: string) => navigate(href, "pushState"),
    replace: (href: string) => navigate(href, "replaceState"),
    back: () => window.history.back(),
    forward: () => window.history.forward(),
  };
  return {
    Link: (props: ComponentProps<"a">) => <a {...props} />,
    useRouter: () => router,
  };
});

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { hrRefs } from "@/lib/convex/hrApi";

type Reference = Parameters<typeof getFunctionName>[0];
type Args = Record<string, unknown>;

export const TODAY = "2026-12-23";
export const MORNING: ShiftRow = {
  id: "s-am",
  code: "AM",
  name: "Morning",
  color: "sky",
  status: "ACTIVE",
  startTime: "08:00",
  endTime: "17:00",
  endsNextDay: false,
  breakMinutes: 60,
  version: 3,
};
export const NIGHT: ShiftRow = {
  ...MORNING,
  id: "s-pm",
  code: "PM",
  name: "Night",
  color: "violet",
  startTime: "20:00",
  endTime: "05:00",
  endsNextDay: true,
  version: 1,
};

/** Monday to Friday 08:00–17:00, the hours of the Morning shift. */
const usualPlan = (date: string): DayPlanView =>
  [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay())
    ? { kind: "NONWORKING", reason: "UNSCHEDULED" }
    : {
        kind: "SCHEDULED",
        startTime: "08:00",
        endTime: "17:00",
        endsNextDay: false,
      };
const planOf = (date: string, assignment: Assignment): DayPlanView =>
  assignment === null
    ? usualPlan(date)
    : assignment.kind === "OFF"
      ? { kind: "NONWORKING", reason: "OFF" }
      : {
          kind: "SCHEDULED",
          startTime: assignment.startTime,
          endTime: assignment.endTime,
          endsNextDay: assignment.endsNextDay,
          shiftCode: assignment.code,
        };
export const assigned = (shift: ShiftRow): Assignment => ({
  kind: "SHIFT",
  shiftId: shift.id,
  code: shift.code,
  name: shift.name,
  color: shift.color,
  version: shift.version,
  startTime: shift.startTime,
  endTime: shift.endTime,
  endsNextDay: shift.endsNextDay,
});

export interface Person {
  readonly id: string;
  readonly code: string;
  readonly displayName: string;
  readonly status?: string;
}
type Day = Partial<Pick<RosterCell, "assignment" | "lock" | "plan">> & {
  revision?: number;
};
export type Command = {
  readonly requestId: string;
  readonly action: { kind: string; shiftId?: string };
  readonly cells: readonly {
    employeeId: string;
    date: string;
    expectedRevision: number;
  }[];
};
const REFUSED: Partial<Record<CellLock, string>> = {
  RECORDED: "ROSTER_DAY_RECORDED",
  PERIOD_CLOSED: "PERIOD_CLOSED",
  FROZEN: "ROSTER_DAY_FROZEN",
  LEAVE_CLAIMED: "ROSTER_DAY_LEAVE_CLAIMED",
};

export class RosterServer {
  people: Person[] = [
    { id: "e1", code: "E001", displayName: "Somchai Kaew" },
    { id: "e2", code: "E002", displayName: "Malee Srisuk" },
  ];
  shifts: ShiftRow[] = [MORNING, NIGHT];
  holidays = new Map<string, string>();
  departments: { id: string; name: string }[] = [
    { id: "d1", name: "Warehouse" },
  ];
  patterns: unknown[] = [];
  /** People per page, whatever the screen asks for. */
  pageSize = 50;
  readonly sent: Command[] = [];
  readonly calls: { readonly name: string; readonly args: Args }[] = [];
  readonly asked: Args[] = [];
  /** Another answer for a query: a value, or a function of its arguments. */
  readonly answers = new Map<string, unknown>();
  readonly #days = new Map<string, Day>();

  constructor() {
    this.accept(hrRefs.assignRoster, (command: Command) =>
      this.assign(command),
    );
  }
  answer(reference: Reference, value: unknown) {
    this.answers.set(getFunctionName(reference), value);
  }
  /** What a write answers: a value, or a function of its arguments. */
  accept<Args>(
    reference: Reference,
    value: unknown | ((args: Args) => unknown),
  ) {
    const name = getFunctionName(reference);
    registerTestMutation(reference, async (args: Args) => {
      this.calls.push({ name, args: args as Record<string, unknown> });
      const answered = await (typeof value === "function"
        ? (value as (args: Args) => unknown)(args)
        : value);
      this.#changed();
      return { ok: true, value: answered };
    });
  }
  /** What is known about a day before the screen opens, or changes behind it. */
  day(employeeId: string, date: string, day: Day) {
    const key = `${employeeId}:${date}`;
    this.#days.set(key, { ...this.#days.get(key), ...day });
  }
  /** Somebody else's change reaches every open screen. */
  async publish(change?: () => void) {
    await act(async () => {
      change?.();
      this.#changed();
    });
  }
  #changed() {
    bridge.version += 1;
    for (const listener of bridge.listeners) listener();
  }
  cell(employeeId: string, date: string): RosterCell {
    const day = this.#days.get(`${employeeId}:${date}`) ?? {};
    const assignment = day.assignment ?? null;
    const holidayName = this.holidays.get(date);
    return {
      date,
      revision: day.revision ?? 0,
      assignment,
      plan:
        day.plan ??
        (holidayName === undefined
          ? planOf(date, assignment)
          : { kind: "NONWORKING", reason: "HOLIDAY", holidayName }),
      recorded: day.lock === "RECORDED",
      lock: day.lock ?? null,
    };
  }
  roster(args: Args) {
    this.asked.push(args);
    const dates: { date: string; weekday: number; holidayName?: string }[] = [];
    for (
      let at = new Date(`${args.from as string}T00:00:00Z`);
      at.toISOString().slice(0, 10) <= (args.to as string);
      at = new Date(at.getTime() + 86_400_000)
    ) {
      const date = at.toISOString().slice(0, 10);
      const holidayName = this.holidays.get(date);
      dates.push({
        date,
        weekday: ((at.getUTCDay() + 6) % 7) + 1,
        ...(holidayName === undefined ? {} : { holidayName }),
      });
    }
    const search = String(args.search ?? "").toLowerCase();
    const found = this.people.filter((person) =>
      person.displayName.toLowerCase().includes(search),
    );
    const start = Number(args.cursor ?? 0);
    const end = start + this.pageSize;
    return {
      ok: true,
      today: TODAY,
      site: { id: "w1", code: "HQ", name: "Head office" },
      dates,
      shifts: this.shifts,
      shiftsComplete: true,
      status: "ready",
      isDone: end >= found.length,
      continueCursor: String(end),
      page: found.slice(start, end).map((person) => ({
        status: "ACTIVE",
        departmentId: null,
        departmentName: null,
        ...person,
        cells: dates.map(({ date }) => this.cell(person.id, date)),
      })),
    };
  }
  assign(command: Command) {
    this.sent.push(command);
    if (new Set(command.cells.map((cell) => cell.date.slice(0, 7))).size > 1)
      throw new Error("One command holds the days of one month");
    const refuse = (code: string, reason?: string) => ({
      written: false,
      error: { code, ...(reason === undefined ? {} : { reason }) },
    });
    const shift = this.shifts.find((row) => row.id === command.action.shiftId);
    for (const { employeeId, date, expectedRevision } of command.cells) {
      const cell = this.cell(employeeId, date);
      const code = cell.lock === null ? undefined : REFUSED[cell.lock];
      if (code !== undefined) return refuse(code, `${employeeId}:${date}`);
      if (cell.revision !== expectedRevision)
        return refuse("ROSTER_STALE", `${employeeId}:${date}`);
    }
    const cells = command.cells.map(({ employeeId, date }) => {
      const revision = this.cell(employeeId, date).revision + 1;
      this.day(employeeId, date, {
        revision,
        assignment:
          command.action.kind === "SHIFT"
            ? assigned(shift!)
            : command.action.kind === "OFF"
              ? { kind: "OFF" }
              : null,
      });
      return { employeeId, date, revision };
    });
    return { written: true, documentId: "roster", cells };
  }
  readonly query = (name: string, args: unknown): unknown => {
    const value = this.answers.has(name)
      ? this.answers.get(name)
      : {
          [getFunctionName(hrRefs.roster)]: (a: Args) => this.roster(a),
          [getFunctionName(hrRefs.shifts)]: {
            ok: true,
            complete: true,
            items: this.shifts,
          },
          [getFunctionName(hrRefs.departmentOptions)]: {
            items: this.departments,
          },
          [getFunctionName(hrRefs.shiftPatterns)]: {
            ok: true,
            items: this.patterns,
          },
        }[name];
    const answered =
      typeof value === "function"
        ? (value as (a: Args) => unknown)(args as Args)
        : value;
    return answered === undefined
      ? undefined
      : { ok: true, requestId: "query", value: answered };
  };
  callsTo(reference: Reference) {
    const name = getFunctionName(reference);
    return this.calls
      .filter((call) => call.name === name)
      .map((call) => call.args);
  }
}

let actor = 0;
/** A new server, a new signed-in HR officer and an app opened on Today. */
export function startRoster() {
  const server = new RosterServer();
  bridge.query = server.query;
  bridge.version += 1;
  bridge.access = {
    status: "READY",
    permissions: ["hr.schedule.manage"],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: TODAY,
    identityKey: `org-a:user-${++actor}`,
    sites: [{ id: "w1", code: "HQ", name: "Head office" }],
    sitesComplete: true,
  };
  window.sessionStorage.clear();
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/today");
  return { server, stop: trackAppHistory() };
}
export const access = () => bridge.access;

/** Go to a screen from Today, as a person would. */
export function openScreen(
  Screen: FC,
  url: string,
  locale: "en" | "th" = "en",
) {
  window.history.pushState({}, "", url);
  return renderWithIntl(
    <NavigationGuardProvider>
      <main>
        <Screen />
      </main>
    </NavigationGuardProvider>,
    { locale, workspace: false, preserveProviders: true },
  );
}
export const here = () =>
  window.location.pathname + window.location.search + window.location.hash;
export async function traverse(delta: "back" | "forward") {
  await act(async () => {
    window.history[delta]();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
}
export function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise((done, failed) => {
    resolve = done;
    reject = failed;
  });
  return { promise, resolve, reject };
}
