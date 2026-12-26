import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  asked: [] as { name: string; args: Record<string, unknown> }[],
  access: {} as Record<string, unknown>,
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) => {
      if (args === "skip") return undefined;
      const key = name(reference);
      state.asked.push({ name: key, args: args as Record<string, unknown> });
      const value = state.queries.get(key);
      return typeof value === "function" ? value(args) : value;
    },
    useMutation: getTestMutation,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => state.access,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown }) => (
    <a href={href} {...rest}>
      {children as never}
    </a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";

import { TeamTodayScreen } from "./TeamTodayScreen";

const TODAY = "2026-12-26";
const FRIDAY = "2026-12-25";
const at = (date: string, time: string) =>
  Date.parse(`${date}T${time}:00+07:00`);
const ref = (reference: Parameters<typeof getFunctionName>[0]) =>
  getFunctionName(reference);
const answer = (value: unknown) => ({ ok: true, requestId: "q", value });
const written = (value: Record<string, unknown> = {}) => ({
  ok: true,
  requestId: "q",
  value: { written: true, ...value },
});

const line = (date: string, patch: Record<string, unknown> = {}) => ({
  date,
  weekday: date === TODAY ? 6 : 5,
  group: "IN",
  chips: ["ON_TIME", "WORKING"],
  plan: {
    kind: "SCHEDULED",
    startAt: at(date, "08:00"),
    endAt: at(date, "17:00"),
    startTime: "08:00",
    endTime: "17:00",
    endsNextDay: false,
    breakMinutes: 60,
  },
  startAt: at(date, "07:55"),
  endAt: null,
  lateMinutes: 0,
  earlyLeaveMinutes: 0,
  ...patch,
});
const person = (
  employeeId: string,
  name: string,
  days: readonly ReturnType<typeof line>[],
  patch: Record<string, unknown> = {},
) => ({
  employeeId,
  code: `AB-${employeeId}`,
  name,
  group: days[0]!.group,
  own: false,
  days,
  ...patch,
});
const ARTHIT = person("a1", "Arthit Wongdee", [
  line(FRIDAY, {
    group: "FIX",
    chips: ["ON_TIME", "MISSING_END"],
    startAt: at(FRIDAY, "07:58"),
  }),
  line(TODAY),
]);
const NATT = person("n1", "Natt Chai", [
  line(TODAY, {
    group: "FIX",
    chips: ["NOT_CLOCKED_IN"],
    startAt: null,
    remindedAt: null,
    canRemind: true,
  }),
]);
const KANYA = person("k1", "Kanya Phrom", [
  line(TODAY, {
    group: "FIX",
    chips: ["PENDING_CORRECTION"],
    startAt: null,
    waiting: { kind: "LEAVE", leaveType: "SICK", requestId: "leave1" },
  }),
]);
const PIM = person("p1", "Pim Boon", [line(TODAY)]);
const SOMCHAI = person("s1", "Somchai Kit", [
  line(TODAY, {
    group: "LATE",
    chips: ["LATE", "WORKING"],
    startAt: at(TODAY, "08:21"),
    lateMinutes: 21,
  }),
]);

function people(rows: readonly ReturnType<typeof person>[]) {
  state.queries.set(ref(hrRefs.teamPage), (args: { part: string }) =>
    answer({
      ok: true,
      status: "ready",
      page: rows.filter((row) =>
        args.part === "REST" ? row.group !== "FIX" : row.group === args.part,
      ),
      isDone: true,
      continueCursor: "",
      scanned: rows.length,
      today: TODAY,
      now: at(TODAY, "09:14"),
      timezone: "Asia/Bangkok",
      refreshAt: at(TODAY, "09:24"),
    }),
  );
  const groups = { FIX: 0, AWAY: 0, LATE: 0, IN: 0, LATER: 0, OFF: 0 };
  for (const row of rows) groups[row.group as keyof typeof groups] += 1;
  state.queries.set(
    ref(hrRefs.teamGroups),
    answer({
      ok: true,
      today: TODAY,
      total: rows.length,
      groups,
      now: at(TODAY, "09:14"),
      refreshAt: at(TODAY, "09:24"),
    }),
  );
}
function dayOf(row: ReturnType<typeof person>, revision = 1) {
  const day = row.days[0]!;
  state.queries.set(
    ref(hrRefs.reviewDayDetail),
    answer({
      ok: true,
      timezone: "Asia/Bangkok",
      today: TODAY,
      detail: {
        businessDate: day.date,
        revision,
        ...(day.startAt === null ? {} : { originalStartAt: day.startAt }),
      },
    }),
  );
}
const show = (locale: "en" | "th" = "en") =>
  renderWithIntl(
    <NavigationGuardProvider>
      <TeamTodayScreen />
    </NavigationGuardProvider>,
    { locale, hrWorkflow: "team", preserveProviders: true },
  );
const names = () =>
  screen
    .getAllByTestId("team-line")
    .map((row) => within(row).getAllByRole("button")[0]!.textContent);
const mutation = (reference: Parameters<typeof getFunctionName>[0]) => {
  const send = vi.fn();
  registerTestMutation(reference, send);
  return send;
};

beforeEach(() => {
  state.queries.clear();
  state.asked.length = 0;
  state.access = {
    status: "READY",
    permissions: [HR_CODES.self, HR_CODES.review],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: TODAY,
    sites: [{ id: "w1", code: "HQ", name: "Head office" }],
    identityKey: "org-a:user-a",
  };
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/en/hr/team");
});

describe("the list", () => {
  it("puts what is open on top, then late before in, with its day in words", () => {
    people([PIM, SOMCHAI, ARTHIT]);
    show();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Team today",
    );
    expect(screen.getByText("3 people")).toBeInTheDocument();
    // Arthit's open Friday, his own today, then the others.
    expect(names()).toEqual(["Arthit W.", "", "Somchai K.", "Pim B."]);
    const rows = screen.getAllByTestId("team-line");
    expect(rows[0]).toHaveTextContent("Fri: No clock-out");
    expect(rows[2]).toHaveTextContent("Late 21 min");
    expect(
      within(rows[2]!).getByRole("img", {
        name: "Shift 08:00–17:00 · In 08:21 · Late 21 min",
      }),
    ).toBeInTheDocument();
  });

  it("shows exact times on a tap", () => {
    people([SOMCHAI]);
    show();
    const row = screen.getByTestId("team-line");
    const name = within(row).getByRole("button", { name: "Somchai Kit" });
    expect(name).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(name);
    expect(name).toHaveAttribute("aria-expanded", "true");
    expect(within(row).getByText(/AB-s1 · Shift 08:00–17:00/)).toBeVisible();
  });

  it("filters by a group and keeps the choice in the address", () => {
    people([PIM, SOMCHAI, ARTHIT]);
    show();
    fireEvent.click(screen.getByRole("button", { name: "1 Late" }));
    expect(names()).toEqual(["Somchai K."]);
    expect(window.location.search).toBe("?group=LATE");
    fireEvent.click(screen.getByRole("button", { name: "0 Away" }));
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
  });

  it("shows the list without numbers when the set is too large to count", () => {
    people([PIM]);
    state.queries.set(
      ref(hrRefs.teamGroups),
      answer({ ok: false, code: "LIMIT_EXCEEDED" }),
    );
    show();
    expect(screen.getByRole("button", { name: "To fix" })).toBeInTheDocument();
    expect(names()).toEqual(["Pim B."]);
  });

  it("folds many open days of one person behind one line", () => {
    const open = (date: string) =>
      line(date, {
        group: "FIX",
        chips: ["MISSING_RECORD"],
        startAt: null,
      });
    people([
      person("o1", "Orn Dee", [
        open("2026-12-21"),
        open("2026-12-22"),
        open("2026-12-23"),
      ]),
    ]);
    show();
    expect(screen.getAllByTestId("team-line")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "2 more days to fix" }));
    expect(screen.getAllByTestId("team-line")).toHaveLength(3);
  });

  it("is everybody, not a team, for HR", () => {
    people([PIM]);
    state.access.permissions = [
      HR_CODES.self,
      HR_CODES.review,
      HR_CODES.requests,
    ];
    show();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Everyone today",
    );
  });

  it("asks nothing without the permission", () => {
    people([PIM]);
    state.access.permissions = [HR_CODES.self];
    show();
    expect(screen.getByTestId("hr-denied")).toBeInTheDocument();
    expect(state.asked).toEqual([]);
  });
});

describe("adding a missing clock-out", () => {
  it("takes three taps in Thai: pencil, reason, save", async () => {
    people([ARTHIT]);
    dayOf(ARTHIT, 4);
    const save = mutation(hrRefs.disposeDay).mockResolvedValue(written());
    show("th");
    fireEvent.click(
      screen.getByRole("button", { name: "เพิ่มเวลาออกของ Arthit Wongdee" }),
    );
    // The planned end is filled in, a reason never is.
    expect(screen.getByLabelText("เวลาออก")).toHaveValue("17:00");
    expect(screen.getByLabelText("เหตุผลอื่น")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "ลืมลงเวลา" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "บันทึกเวลา" }));
    });
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        employeeId: "a1",
        businessDate: FRIDAY,
        expectedRevision: 4,
        disposition: "WORKED",
        end: { minute: 1020, nextDay: false },
        reason: "ลืมลงเวลา",
      }),
    );
    expect(save.mock.calls[0]![0]).not.toHaveProperty("start");
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "แก้เวลาของ Arthit Wongdee แล้ว",
      ),
    );
    expect(screen.queryByLabelText("เวลาออก")).not.toBeInTheDocument();
  });

  it.each([
    [
      "night shift",
      ["20:00", "05:00", true],
      ["01:00", "05:00"],
      { minute: 60, nextDay: true },
      { minute: 300, nextDay: true },
    ],
    [
      "shift from midnight",
      ["00:00", "08:00", false],
      ["23:50", "08:00"],
      { minute: 1430, nextDay: false, previousDay: true },
      { minute: 480, nextDay: false },
    ],
  ] as const)(
    "puts typed times of a %s on the right day",
    async (_name, [startTime, endTime, endsNextDay], typed, start, end) => {
      const arthit = person("a1", "Arthit Wongdee", [
        line(FRIDAY, {
          group: "FIX",
          chips: ["MISSING_RECORD"],
          startAt: null,
          plan: {
            kind: "SCHEDULED",
            startAt: at(FRIDAY, startTime),
            endAt: at(endsNextDay ? TODAY : FRIDAY, endTime),
            startTime,
            endTime,
            endsNextDay,
            breakMinutes: 60,
          },
        }),
      ]);
      people([arthit]);
      dayOf(arthit);
      const save = mutation(hrRefs.disposeDay).mockResolvedValue(written());
      show();
      fireEvent.click(
        screen.getByRole("button", { name: "Add times for Arthit Wongdee" }),
      );
      for (const [index, label] of ["Clock-in", "Clock-out"].entries())
        fireEvent.change(screen.getByLabelText(label), {
          target: { value: typed[index] },
        });
      fireEvent.click(screen.getByRole("button", { name: "Forgot" }));
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Save time" }));
      });
      expect(save.mock.calls[0]![0]).toMatchObject({ start, end });
    },
  );
  it("does not send a reason of two letters, and says why", async () => {
    people([ARTHIT]);
    dayOf(ARTHIT);
    const save = mutation(hrRefs.disposeDay);
    show();
    fireEvent.click(
      screen.getByRole("button", { name: "Add clock-out for Arthit Wongdee" }),
    );
    const other = screen.getByLabelText("Other reason");
    fireEvent.change(other, { target: { value: "ok" } });
    const button = screen.getByRole("button", { name: "Save time" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    await act(async () => {
      fireEvent.click(button);
    });
    expect(save).not.toHaveBeenCalled();
    expect(other).toHaveAccessibleDescription(/3/);
    expect(other).toHaveFocus();
  });

  it("asks before it replaces a day somebody else changed", async () => {
    people([ARTHIT]);
    dayOf(ARTHIT, 1);
    const save = mutation(hrRefs.disposeDay).mockResolvedValue(written());
    const view = show();
    fireEvent.click(
      screen.getByRole("button", { name: "Add clock-out for Arthit Wongdee" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Forgot" }));
    dayOf(ARTHIT, 2);
    view.rerender(
      <NavigationGuardProvider>
        <TeamTodayScreen />
      </NavigationGuardProvider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save time" }));
    });
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This day changed after you started",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Use the current record" }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save time" }));
    });
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 2, reason: "Forgot" }),
    );
  });

  it("offers absent for a day without any time, and sends no times with it", async () => {
    const nobody = person("o1", "Orn Dee", [
      line(FRIDAY, { group: "FIX", chips: ["MISSING_RECORD"], startAt: null }),
    ]);
    people([nobody]);
    dayOf(nobody, 0);
    const save = mutation(hrRefs.disposeDay).mockResolvedValue(written());
    show();
    fireEvent.click(
      screen.getByRole("button", { name: "Add times for Orn Dee" }),
    );
    expect(screen.getByLabelText("Clock-in")).toHaveValue("08:00");
    fireEvent.click(screen.getByRole("button", { name: "Absent" }));
    expect(screen.queryByLabelText("Clock-in")).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save time" }));
    });
    const sent = save.mock.calls[0]![0];
    expect(sent).toMatchObject({ disposition: "ABSENT", reason: "Absent" });
    expect(sent).not.toHaveProperty("start");
    expect(sent).not.toHaveProperty("end");
  });

  it("keeps HR's own row without an action", () => {
    people([{ ...ARTHIT, own: true }]);
    show();
    expect(
      screen.queryByRole("button", { name: /Add clock-out/ }),
    ).not.toBeInTheDocument();
  });
});

describe("the numbers and the lists", () => {
  /** The clock each of the three was last asked with. */
  const clocks = () =>
    new Map(
      state.asked
        .filter(({ name }) => name.startsWith("hr/teamToday:"))
        .map(({ name, args }) => [
          `${name}:${String(args.part ?? "")}`,
          Number(args.clockRefresh),
        ]),
    );
  const together = () => {
    const asked = clocks();
    expect(asked.size).toBe(3);
    expect(new Set(asked.values()).size).toBe(1);
    return [...asked.values()][0]!;
  };
  afterEach(() => vi.useRealTimers());

  it("are read again at the same moment, the earliest that any may change", async () => {
    vi.useFakeTimers({ now: at(TODAY, "09:14") });
    people([ARTHIT, PIM]);
    // The next shift of the people listed starts before the numbers are due.
    const page = state.queries.get(ref(hrRefs.teamPage)) as (args: object) => {
      value: object;
    };
    state.queries.set(ref(hrRefs.teamPage), (args: { part: string }) => {
      const { value } = page(args);
      return answer({
        ...value,
        refreshAt: at(TODAY, args.part === "FIX" ? "09:17" : "09:24"),
      });
    });
    show();
    const first = together();
    await act(() => vi.advanceTimersByTimeAsync(2 * 60_000));
    expect(together()).toBe(first);
    await act(() => vi.advanceTimersByTimeAsync(2 * 60_000));
    expect(together()).toBe(at(TODAY, "09:18"));
  });

  it("catch up with each other when somebody else's time came in", async () => {
    vi.useFakeTimers({ now: at(TODAY, "09:14") });
    people([ARTHIT, PIM]);
    show();
    together();
    // A clock-in reached the numbers alone, minutes after the lists.
    state.queries.set(
      ref(hrRefs.teamGroups),
      answer({
        ...(state.queries.get(ref(hrRefs.teamGroups)) as { value: object })
          .value,
        now: at(TODAY, "09:17"),
        refreshAt: at(TODAY, "09:27"),
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(3 * 60_000 + 1_000));
    expect(together()).toBe(at(TODAY, "09:17"));
  });

  it("are read again together once the reader fixed something", async () => {
    people([ARTHIT]);
    dayOf(ARTHIT);
    mutation(hrRefs.disposeDay).mockResolvedValue(written());
    show();
    const first = together();
    fireEvent.click(
      screen.getByRole("button", { name: "Add clock-out for Arthit Wongdee" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Forgot" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save time" }));
    });
    await waitFor(() => expect(together()).toBeGreaterThan(first));
  });

  it("are read again together once the reader reminded somebody", async () => {
    people([NATT]);
    mutation(hrRefs.teamRemind).mockResolvedValue(
      written({ remindedAt: at(TODAY, "09:14") }),
    );
    show();
    const first = together();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remind Natt Chai" }));
    });
    expect(together()).toBeGreaterThan(first);
  });
});

describe("somebody who is not in", () => {
  it("is reminded with one tap", async () => {
    people([NATT]);
    const remind = mutation(hrRefs.teamRemind).mockResolvedValue(
      written({ remindedAt: at(TODAY, "09:14") }),
    );
    show();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remind Natt Chai" }));
    });
    expect(remind).toHaveBeenCalledWith(
      expect.objectContaining({ employeeId: "n1", businessDate: TODAY }),
    );
    expect(
      screen.queryByRole("button", { name: "Remind Natt Chai" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Natt Chai" })).toHaveFocus();
  });

  it("says when they were reminded, and offers it no more", () => {
    people([
      person("n1", "Natt Chai", [
        {
          ...NATT.days[0]!,
          remindedAt: at(TODAY, "09:14"),
          canRemind: false,
        } as ReturnType<typeof line>,
      ]),
    ]);
    show();
    expect(screen.getByTestId("team-line")).toHaveTextContent("Reminded 09:14");
    expect(
      screen.queryByRole("button", { name: "Remind Natt Chai" }),
    ).not.toBeInTheDocument();
  });

  it("opens the leave request that waits", () => {
    people([KANYA]);
    show();
    expect(screen.getByTestId("team-line")).toHaveTextContent(
      "Sick leave, not decided",
    );
    expect(
      screen.getByRole("link", { name: "Open Kanya Phrom" }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("/hr/leave/review/leave1"),
    );
  });
});
