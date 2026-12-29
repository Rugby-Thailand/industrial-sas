import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { hrRefs } from "@/lib/convex/hrApi";
import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { selectOptionLabels } from "@tests/fixtures/select-control";

type Args = Record<string, unknown>;
const state = vi.hoisted(() => ({
  answers: new Map<string, (args: Record<string, unknown>) => unknown>(),
  search: "",
  query: vi.fn(),
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  const client = {
    query: (ref: Parameters<typeof name>[0], args: Args) =>
      state.query(name(ref), args),
  };
  return {
    useQuery: (ref: Parameters<typeof name>[0], args: Args | "skip") =>
      args === "skip" ? undefined : state.answers.get(name(ref))?.(args),
    useMutation: getTestMutation,
    useConvex: () => client,
  };
});
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.search),
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: ComponentProps<"a">) => (
    <a {...props} href={href} />
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    identityKey: "org:actor",
    permissions: ["hr.self.access"],
    sites: [],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: TODAY,
  }),
  useHrCan: () => true,
}));

import { addDays } from "../format";
import { HrRequestsScreen } from "./RequestsPage";

const TODAY = "2026-12-26";
const ok = (value: unknown) => ({ ok: true, value });
const answer = (name: string, reply: (args: Args) => unknown) =>
  state.answers.set(name, (args) => ok(reply(args)));

/** Works Monday to Saturday, 08:00 to 17:00. */
const ownDay = (date: string, more: object = {}) => ({
  date,
  ...(new Date(`${date}T00:00Z`).getUTCDay() === 0
    ? { kind: "OFF" }
    : {
        kind: "WORK",
        startTime: "08:00",
        endTime: "17:00",
        endsNextDay: false,
      }),
  startAt: Date.parse(`${date}T08:00+07:00`),
  endAt: Date.parse(`${date}T17:00+07:00`),
  leave: false,
  ...(date > TODAY ? {} : { noFix: null }),
  ...more,
});
const enabled = (key: string) => ({
  key,
  enabled: true,
  reasonRequired: true,
  attachmentRequired: false,
  version: 0,
});
const supervisor = {
  label: "SUPERVISOR",
  hr: false,
  names: ["Somchai Kit"],
  more: 0,
};

let days: Record<string, object>;
afterEach(() => vi.useRealTimers());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse(`${TODAY}T09:00:00+07:00`));
  days = {};
  state.answers.clear();
  state.query.mockReset();
  state.search = "";
  sessionStorage.clear();
  window.history.replaceState({}, "", "/en/hr/requests");
  answer("hr/requestSettings:list", () =>
    ["OVERTIME", "OFFSITE", "SHIFT_SWAP", "SHIFT_CHANGE", "LEAVE:ANNUAL"].map(
      enabled,
    ),
  );
  answer("hr/claims:categories", () => []);
  answer("hr/claims:getAdvanceSettings", () => null);
  answer("hr/leave:self", () => ({
    ok: true,
    employeeId: "me",
    today: TODAY,
    gate: null,
    types: ["ANNUAL", "SICK"],
    accounts: [
      {
        type: "ANNUAL",
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        available: 6,
        paidAvailable: 6,
      },
    ],
    requests: [],
  }));
  answer("hr/requestForm:days", ({ from, to }) => {
    const items = [];
    for (let date = String(from); date <= String(to); date = addDays(date, 1))
      items.push(ownDay(date, days[date]));
    return { ok: true, today: TODAY, timezone: "Asia/Bangkok", items };
  });
  answer("hr/requestForm:route", () => ({ ok: true, steps: [supervisor] }));
  const count = ({ from, to }: Args) => {
    const dates = [];
    for (let date = String(from); date <= String(to); date = addDays(date, 1))
      if (ownDay(date).kind === "WORK") dates.push(date);
    return {
      ok: true,
      previewHash: `${String(from)}:${String(to)}`,
      from,
      to,
      dates,
      days: dates.length,
      paidDays: dates.length,
      payPercent: 100,
    };
  };
  answer("hr/leave:preview", count);
  state.query.mockImplementation((_name: string, args: Args) =>
    Promise.resolve(ok(count(args))),
  );
});
afterEach(() => cleanup());

const show = (search = "") => {
  state.search = search;
  window.history.replaceState({}, "", `/en/hr/requests${search}`);
  return renderWithIntl(<HrRequestsScreen />, {
    hrWorkflow: "requests",
    locale: "en",
  });
};
const tap = (name: RegExp) =>
  fireEvent.click(
    within(screen.getByRole("group", { name: "Days" })).getByRole("button", {
      name,
    }),
  );
const reason = () => screen.getByRole("textbox", { name: "Reason" });
const write = (text: string) =>
  fireEvent.change(reason(), { target: { value: text } });
const send = () => screen.getByRole("button", { name: "Send" });
const saved = () =>
  vi.fn((_args: { requestId?: string; details?: unknown }) =>
    Promise.resolve(ok({ written: true, documentId: "new" })),
  );

describe("choosing", () => {
  it("offers only the kinds in use, and a time fix always", () => {
    answer("hr/requestSettings:list", () => [
      enabled("OFFSITE"),
      { ...enabled("OVERTIME"), enabled: false },
    ]);
    answer("hr/leave:self", () => ({
      ok: true,
      employeeId: "me",
      today: TODAY,
      gate: "POLICY_NOT_ACTIVE",
      types: ["ANNUAL"],
      accounts: [],
      requests: [],
    }));
    show();
    const kinds = screen.getByRole("radiogroup", { name: "What to ask for" });
    expect(
      within(kinds)
        .getAllByRole("radio")
        .map((radio) => radio.closest("label")?.textContent),
    ).toEqual(["Time fix", "Off-site"]);
  });

  it("keeps the reason and the days when the kind changes", () => {
    show();
    tap(/28 Dec/);
    write("Customer visit");
    fireEvent.click(screen.getByRole("radio", { name: "Off-site" }));
    expect(reason()).toHaveValue("Customer visit");
    expect(
      screen.getByRole("button", { name: /28 Dec/, pressed: true }),
    ).toBeVisible();
    expect(window.location.search).toBe("?kind=site");
    // What is missing now stands beside the button.
    expect(screen.getByText("Say where")).toBeVisible();
    expect(send()).toBeDisabled();
  });

  it("keeps what was typed while the sent list shows", () => {
    answer("hr/myRequests:list", () => ({
      ok: true,
      today: TODAY,
      timezone: "Asia/Bangkok",
      items: [],
      complete: true,
    }));
    show();
    write("Customer visit");
    fireEvent.click(screen.getByRole("tab", { name: "Sent" }));
    expect(screen.getByText("No requests yet")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "New request" }));
    expect(reason()).toHaveValue("Customer visit");
  });

  it("asks before Back throws away what was typed", async () => {
    window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/today");
    const stop = trackAppHistory();
    window.history.pushState({}, "", "/en/hr/requests");
    try {
      renderWithIntl(
        <NavigationGuardProvider>
          <HrRequestsScreen />
        </NavigationGuardProvider>,
        { hrWorkflow: "requests", locale: "en" },
      );
      write("Customer visit");
      // The guard may keep this traversal to itself, so wait for time instead.
      await act(async () => {
        window.history.back();
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(await screen.findByRole("dialog")).toHaveTextContent(/unsaved/i);
      expect(window.location.pathname).toBe("/en/hr/requests");
      expect(
        screen.getByRole("textbox", { name: "Reason", hidden: true }),
      ).toHaveValue("Customer visit");
    } finally {
      stop();
    }
  });
});

describe("a rule of the company", () => {
  const rules = (more: object) =>
    answer("hr/requestSettings:list", () => [
      { ...enabled("OFFSITE"), ...more },
    ]);

  it("is known before anything is sent, with its number of days", async () => {
    rules({ minAdvanceDays: 3 });
    answer("hr/requestForm:allowed", ({ date }) => ({
      ok: true,
      reason: String(date) < "2026-12-29" ? "REQUEST_NOTICE_REQUIRED" : null,
    }));
    show("?kind=site");
    tap(/28 Dec/);
    expect(await screen.findByText("Ask at least 3 days ahead")).toBeVisible();
    expect(send()).toBeDisabled();
    tap(/28 Dec/);
    tap(/30 Dec/);
    expect(await screen.findByText("Say where")).toBeVisible();
  });

  it("is not asked for where there is none", async () => {
    const asked = vi.fn(() => ({ ok: true, reason: null }));
    answer("hr/requestForm:allowed", asked);
    rules({});
    show("?kind=site");
    tap(/28 Dec/);
    await act(() => new Promise((resolve) => setTimeout(resolve, 350)));
    expect(asked).not.toHaveBeenCalled();
  });
});

describe("what is said once it is sent", () => {
  const sendPlace = (answerOfServer: object) => {
    const submit = registerTestMutation(
      hrRefs.submitRequest,
      vi.fn(() =>
        Promise.resolve(
          ok({ written: true, documentId: "new", ...answerOfServer }),
        ),
      ),
    );
    show("?kind=site");
    tap(/28 Dec/);
    write("Customer visit");
    fireEvent.change(screen.getByRole("textbox", { name: "Place" }), {
      target: { value: "ABC" },
    });
    fireEvent.click(send());
    return submit;
  };
  const steps = (...route: object[]) =>
    answer("hr/requestForm:route", () => ({ ok: true, steps: route }));

  it("never calls it approved because the approvers are not known yet", async () => {
    state.answers.delete("hr/requestForm:route");
    sendPlace({ status: "PENDING", hr: false });
    expect(await screen.findByText("Sent. Waiting for approval")).toBeVisible();
  });

  it("names HR when the server passed it on, whatever the flow said", async () => {
    steps();
    sendPlace({ status: "PENDING", hr: true });
    expect(await screen.findByText("Sent. Waiting for HR")).toBeVisible();
  });

  it("says approved when the server approved it", async () => {
    // The flow changed after the form opened.
    steps(supervisor);
    sendPlace({ status: "APPROVED", hr: false });
    expect(await screen.findByText("Sent and approved")).toBeVisible();
  });
});

describe("leave", () => {
  it("shows what is left of every type, and how this year went, before a day is chosen", () => {
    const self = {
      ok: true,
      employeeId: "me",
      today: TODAY,
      gate: null,
      types: ["ANNUAL", "SICK", "MILITARY"],
      accounts: [
        {
          type: "ANNUAL",
          periodStart: "2026-01-01",
          periodEnd: "2026-12-31",
          available: 6,
          paidAvailable: 6,
          used: 3,
          reserved: 1,
          uncountedBefore: "2026-12-22",
        },
        {
          type: "SICK",
          periodStart: "2026-01-01",
          periodEnd: "2026-12-31",
          available: 0,
          paidAvailable: 0,
          used: 32,
          reserved: 0,
        },
      ],
      requests: [],
    };
    answer("hr/leave:self", () => self);
    show("?kind=leave");
    expect(
      screen.getByText(
        "6 days left · 3 days used · 1 day waiting for approval",
      ),
    ).toBeVisible();
    expect(selectOptionLabels("Type of leave")).toEqual([
      "Annual leave6 days left",
      "Sick leave0 paid days left",
      "Military call-up",
    ]);
    expect(
      screen.getByRole("option", { name: "Annual leave" }),
    ).toHaveAccessibleDescription("6 days left");
    expect(
      screen.getByText("Days used before 22 Dec 2026 are not counted yet"),
    ).toBeVisible();
  });

  it("starts over when the account is linked to another employee", () => {
    const page = show("?kind=leave");
    write("My own trip");
    page.unmount();
    let employeeId = "me";
    const before = state.answers.get("hr/leave:self")!;
    state.answers.set("hr/leave:self", (args) => {
      const { ok: _, value } = before(args) as { ok: true; value: object };
      return ok({ ...value, employeeId });
    });
    const view = renderWithIntl(<HrRequestsScreen />, {
      hrWorkflow: "requests",
      locale: "en",
      preserveProviders: true,
    });
    write("My own trip");
    employeeId = "somebody-else";
    view.rerender(<HrRequestsScreen />);
    expect(reason()).toHaveValue("");
  });

  it("says so when this company does not take leave here", () => {
    answer("hr/leave:self", () => ({
      ok: true,
      employeeId: "me",
      today: TODAY,
      gate: "POLICY_NOT_ACTIVE",
      types: ["ANNUAL"],
      accounts: [],
      requests: [],
    }));
    show("?kind=leave");
    expect(
      screen.getByText("Leave cannot be asked for here yet"),
    ).toBeVisible();
  });

  it("does not count a day off inside the range, and sends once", async () => {
    const submit = registerTestMutation(hrRefs.submitLeave, saved());
    show();
    tap(/26 Dec/);
    tap(/28 Dec/);
    write("Family trip");
    expect(
      await screen.findByText(
        "2 days of leave · 1 day off not counted · 4 of 6 days left after this",
      ),
    ).toBeVisible();
    expect(screen.getByText("Somchai K.")).toBeVisible();
    await waitFor(() => expect(send()).toBeEnabled());
    const button = send();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(
      await screen.findByText("Sent. Waiting for Somchai K."),
    ).toBeVisible();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "ANNUAL",
        from: "2026-12-26",
        to: "2026-12-28",
        reason: "Family trip",
        expectedPreviewHash: "2026-12-26:2026-12-28",
      }),
    );
  });

  /** Leave in 2027 has no leave year until `renew` has run. */
  const nextYear = (renew: (args: Args) => Promise<unknown>) => {
    let ready = false;
    const count = state.answers.get("hr/leave:preview")!;
    state.answers.set("hr/leave:preview", (args) =>
      String(args.from) < "2027" || ready
        ? ok({
            ...(count(args) as { value: object }).value,
            type: args.type,
            left: { available: 9, paidAvailable: 9 },
          })
        : ok({ ok: false, code: "OPENING_BALANCE_REQUIRED" }),
    );
    const run = vi.fn(async (args: Args) => {
      const answer = await renew(args);
      ready = (answer as { value: { written: boolean } }).value.written;
      return answer;
    });
    registerTestMutation(hrRefs.renewLeaveEntitlements, run as never);
    return run;
  };

  it("gets the next leave year ready by itself, once, and shows its days", async () => {
    let finish = (_: unknown) => {};
    const renew = nextYear(() => new Promise((resolve) => (finish = resolve)));
    show("?kind=leave&date=2027-01-04");
    expect(
      await screen.findByText("Getting your leave days ready…"),
    ).toBeVisible();
    expect(send()).toBeDisabled();
    // The days of this year say nothing about the next.
    expect(screen.queryByText(/6 days/)).toBeNull();
    await act(async () => finish(ok({ written: true, documentId: "a" })));
    expect(
      await screen.findByText("1 day of leave · 8 of 9 days left after this"),
    ).toBeVisible();
    tap(/6 Jan/);
    expect(
      await screen.findByText("3 days of leave · 6 of 9 days left after this"),
    ).toBeVisible();
    expect(renew).toHaveBeenCalledTimes(1);
    expect(renew).toHaveBeenCalledWith({
      requestId: expect.any(String),
      asOf: "2027-01-04",
    });
    expect(document.body.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it.each([
    [
      "ANNUAL_ROLLOVER_PENDING_RESERVATIONS",
      /Ask your approver to answer it first/,
    ],
    ["OPENING_BALANCE_REQUIRED", /Ask HR to add them/],
  ])(
    "says who can help when the server refuses with %s",
    async (code, words) => {
      const renew = nextYear(() =>
        Promise.resolve(ok({ written: false, error: { code } })),
      );
      show("?kind=leave&date=2027-01-04");
      write("Family trip");
      expect(await screen.findByText(words)).toBeVisible();
      expect(send()).toBeDisabled();
      expect(renew).toHaveBeenCalledTimes(1);
      expect(document.body.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    },
  );

  it("offers another try with the same command when the answer is lost", async () => {
    let lost = true;
    const renew = nextYear(() =>
      lost
        ? Promise.reject(new Error("offline"))
        : Promise.resolve(ok({ written: true, documentId: "a" })),
    );
    show("?kind=leave&date=2027-01-04");
    expect(
      await screen.findByText("Your leave days could not be prepared"),
    ).toBeVisible();
    lost = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByText("1 day of leave · 8 of 9 days left after this"),
    ).toBeVisible();
    expect(renew).toHaveBeenCalledTimes(2);
    expect(renew.mock.calls[1]).toEqual(renew.mock.calls[0]);
  });

  it("brings over what is left of the last leave year when the form opens", async () => {
    const renew = registerTestMutation(
      hrRefs.renewLeaveEntitlements,
      vi.fn(async () => ok({ written: true, documentId: "a" })) as never,
    );
    answer("hr/leave:self", () => ({
      ok: true,
      employeeId: "me",
      today: TODAY,
      gate: null,
      types: ["ANNUAL"],
      accounts: [
        {
          type: "ANNUAL",
          available: 6,
          paidAvailable: 6,
          rolloverPending: true,
        },
      ],
      requests: [],
    }));
    show();
    await waitFor(() => expect(renew).toHaveBeenCalledTimes(1));
    expect(renew).toHaveBeenCalledWith({ requestId: expect.any(String) });
  });

  it("does not send when the days changed since they were shown", async () => {
    const submit = registerTestMutation(hrRefs.submitLeave, saved());
    show();
    tap(/28 Dec/);
    write("Family trip");
    await waitFor(() => expect(send()).toBeEnabled());
    state.query.mockResolvedValue(
      ok({ ok: true, previewHash: "x", days: 0.5, paidDays: 0.5 }),
    );
    fireEvent.click(send());
    expect(
      await screen.findByText(/Your leave calculation changed/),
    ).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
    expect(reason()).toHaveValue("Family trip");
  });

  it("says why the days cannot be taken", async () => {
    answer("hr/leave:preview", () => ({ ok: false, code: "LEAVE_OVERLAP" }));
    show();
    tap(/28 Dec/);
    write("Family trip");
    expect(
      await screen.findByText(/overlap another leave request/),
    ).toBeVisible();
    expect(send()).toBeDisabled();
  });
});

describe("sending", () => {
  const offsite = () => {
    show("?kind=site");
    tap(/28 Dec/);
    fireEvent.change(screen.getByRole("textbox", { name: "Place" }), {
      target: { value: "Bang Na" },
    });
    write("Install");
  };

  it("sends again under the same number after the connection dropped", async () => {
    const submit = saved().mockRejectedValueOnce(new Error("offline"));
    registerTestMutation(hrRefs.submitRequest, submit);
    offsite();
    fireEvent.click(send());
    const retry = await screen.findByRole("button", { name: /again|safely/i });
    expect(reason()).toHaveValue("Install");
    await waitFor(() => expect(send()).toBeDisabled());
    fireEvent.click(retry);
    expect(await screen.findByText(/^Sent\. Waiting for/)).toBeVisible();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]![0].requestId).toBe(
      submit.mock.calls[0]![0].requestId,
    );
    expect(submit.mock.calls[0]![0].details).toEqual({
      kind: "OFFSITE",
      from: "2026-12-28",
      to: "2026-12-28",
      place: "OFFSITE",
      location: "Bang Na",
    });
  });

  it("says there is no connection and sends nothing, for every kind", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const submit = registerTestMutation(hrRefs.submitRequest, saved());
    offsite();
    fireEvent.click(send());
    expect(await screen.findByText(/no (internet|connection)/i)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    fireEvent.click(send());
    expect(await screen.findByText(/^Sent\. Waiting for/)).toBeVisible();
    online.mockRestore();
  });

  it("keeps the draft and says why when the server refuses", async () => {
    registerTestMutation(
      hrRefs.submitRequest,
      vi.fn(() =>
        Promise.resolve(
          ok({ written: false, error: { code: "REQUEST_OVERLAP" } }),
        ),
      ),
    );
    offsite();
    fireEvent.click(send());
    expect(
      await screen.findByText("There is already another request on that day."),
    ).toBeVisible();
    expect(reason()).toHaveValue("Install");
    // Changing something clears the refusal and allows another try.
    write("Install again");
    expect(send()).toBeEnabled();
  });

  it("corrects a request that was sent back and sends that one again", async () => {
    const again = registerTestMutation(hrRefs.resubmitRequest, saved());
    answer("hr/myRequests:one", () => ({
      ok: true,
      today: TODAY,
      timezone: "Asia/Bangkok",
      item: {
        source: "REQUEST",
        id: "sent-back",
        kind: "OFFSITE",
        status: "RETURNED",
        from: "2026-12-29",
        to: "2026-12-29",
        details: { kind: "OFFSITE", place: "OFFSITE", location: "Bang Na" },
        files: [{ id: "file", name: "map.pdf" }],
        reason: "Install",
        note: "Which customer?",
        submittedAt: 1,
        version: 3,
      },
    }));
    show("?edit=sent-back");
    expect(screen.getByText("“Which customer?”")).toBeVisible();
    expect(screen.getByText("map.pdf")).toBeVisible();
    // The kind of a sent request is fixed.
    expect(
      screen.queryByRole("radiogroup", { name: "What to ask for" }),
    ).not.toBeInTheDocument();
    write("Install for ABC");
    fireEvent.click(screen.getByRole("button", { name: "Send again" }));
    await screen.findByText(/^Sent\. Waiting for/);
    expect(again).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "sent-back",
        expectedVersion: 3,
        reason: "Install for ABC",
        attachmentIds: ["file"],
      }),
    );
  });

  it("shows the hours that were asked for, and lets them go", async () => {
    const again = saved();
    registerTestMutation(hrRefs.resubmitRequest, again);
    answer("hr/myRequests:one", () => ({
      ok: true,
      today: TODAY,
      timezone: "Asia/Bangkok",
      item: {
        source: "REQUEST",
        id: "sent-back",
        kind: "OVERTIME",
        status: "RETURNED",
        from: "2026-12-28",
        to: "2026-12-28",
        details: {
          kind: "OVERTIME",
          date: "2026-12-28",
          intervals: [
            { startTime: "17:00", endTime: "18:00", endsNextDay: false },
            { startTime: "19:00", endTime: "20:00", endsNextDay: false },
            { startTime: "21:00", endTime: "22:00", endsNextDay: false },
          ],
        },
        reason: "Stock",
        submittedAt: 1,
        version: 3,
      },
    }));
    answer("hr/overtime:check", () => ({
      ok: true,
      weeklyMinutes: 180,
      requestedMinutes: 180,
      weeklyLimitMinutes: 2160,
      exceedsWeeklyLimit: false,
    }));
    show("?edit=sent-back");
    expect(screen.getByText("And 19:00–20:00")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Remove 21:00–22:00" }));
    expect(screen.queryByText("And 21:00–22:00")).not.toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Send again" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await screen.findByText(/^Sent\. Waiting for/);
    expect(again.mock.calls[0]![0].details).toMatchObject({
      intervals: [{ startTime: "17:00" }, { startTime: "19:00" }],
    });
  });

  it("sends leave that was sent back again as the same request", async () => {
    const again = registerTestMutation(hrRefs.resubmitLeave, saved());
    answer("hr/myRequests:one", () => ({
      ok: true,
      today: TODAY,
      timezone: "Asia/Bangkok",
      item: {
        source: "LEAVE",
        id: "leave-back",
        kind: "LEAVE",
        status: "RETURNED",
        from: "2026-12-29",
        to: "2026-12-29",
        leaveType: "ANNUAL",
        days: 1,
        files: [],
        reason: "Trip",
        note: "Another day please",
        submittedAt: 1,
        version: 4,
      },
    }));
    show("?edit=leave-back");
    expect(screen.getByText("“Another day please”")).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: "Send again" }));
    await screen.findByText(/^Sent\. Waiting for/);
    expect(again).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        leaveRequestId: "leave-back",
        expectedVersion: 4,
        type: "ANNUAL",
        from: "2026-12-29",
        reason: "Trip",
      }),
    );
  });

  it("says that a request already answered cannot be corrected", () => {
    answer("hr/myRequests:one", () => ({
      ok: true,
      today: TODAY,
      timezone: "Asia/Bangkok",
      item: {
        source: "LEAVE",
        id: "gone",
        kind: "LEAVE",
        status: "APPROVED",
        from: "2026-12-29",
        to: "2026-12-29",
        leaveType: "ANNUAL",
        days: 1,
        reason: "Trip",
        submittedAt: 1,
        version: 3,
      },
    }));
    show("?edit=gone");
    expect(
      screen.getByText("This request can no longer be changed"),
    ).toBeVisible();
  });
});

describe("a time fix", () => {
  it("lets Back go when only the reason of the last one is filled in", async () => {
    window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/today");
    const stop = trackAppHistory();
    state.search = "?kind=fix&date=2026-12-24";
    window.history.pushState({}, "", `/en/hr/requests${state.search}`);
    registerTestMutation(hrRefs.submitCorrection, saved());
    try {
      renderWithIntl(
        <NavigationGuardProvider>
          <HrRequestsScreen />
        </NavigationGuardProvider>,
        { hrWorkflow: "requests", locale: "en" },
      );
      write("Forgot");
      fireEvent.click(send());
      fireEvent.click(
        await screen.findByRole("button", { name: "Ask for something else" }),
      );
      expect(reason()).toHaveValue("Forgot");
      await act(async () => {
        window.history.back();
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(window.location.pathname).toBe("/en/hr/today");
    } finally {
      stop();
    }
  });

  it("opens with the day from the address and sends the missing time", async () => {
    days["2026-12-24"] = {
      clockInAt: Date.parse("2026-12-24T07:55+07:00"),
      workedFromAt: Date.parse("2026-12-24T07:55+07:00"),
    };
    const submit = registerTestMutation(hrRefs.submitCorrection, saved());
    show("?kind=fix&date=2026-12-24");
    expect(screen.getByLabelText("In")).toHaveValue("07:55");
    expect(screen.getByLabelText("Out")).toHaveValue("17:00");
    write("Forgot");
    fireEvent.click(send());
    await screen.findByText(/^Sent\. Waiting for/);
    expect(submit).toHaveBeenCalledWith({
      requestId: expect.any(String),
      businessDate: "2026-12-24",
      end: { minute: 1020, nextDay: false },
      reason: "Forgot",
    });
  });

  it("starts at the last day without a time", () => {
    for (let back = 1; back <= 13; back += 1)
      if (back !== 3)
        days[addDays(TODAY, -back)] = { workedFromAt: 1, workedToAt: 2 };
    show("?kind=fix");
    expect(
      screen.getByRole("button", { name: /23 Dec/, pressed: true }),
    ).toHaveAccessibleName(/A time is missing/);
  });

  it("takes one of the two common reasons with a tap", async () => {
    const submit = registerTestMutation(hrRefs.submitCorrection, saved());
    show("?kind=fix&date=2026-12-24");
    const forgot = within(
      screen.getByRole("group", { name: "Common reasons" }),
    ).getAllByRole("button")[0]!;
    fireEvent.click(forgot);
    expect(forgot).toHaveAttribute("aria-pressed", "true");
    expect(reason()).toHaveValue(forgot.textContent);
    fireEvent.click(send());
    await screen.findByText(/^Sent\. Waiting for/);
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({ reason: forgot.textContent }),
    );
  });

  it("says why a day takes no fix instead of asking for times", () => {
    days["2026-12-24"] = { noFix: "HR_DAY_ON_APPROVED_LEAVE" };
    show("?kind=fix&date=2026-12-24");
    expect(screen.queryByLabelText("In")).not.toBeInTheDocument();
    expect(send()).toBeDisabled();
    expect(send()).toHaveAccessibleDescription(/leave/i);
  });
});

describe("a swap", () => {
  const shift = {
    name: "Day",
    color: "amber",
    startTime: "08:00",
    endTime: "17:00",
    endsNextDay: false,
  };
  it("lists who can swap and sends it to that person first", async () => {
    answer("hr/requestForm:swapChoices", () => ({
      ok: true,
      reason: null,
      own: { shift },
      people: [
        {
          id: "thana",
          name: "Thana Klahan",
          shift: { ...shift, name: "Night", startTime: "20:00" },
        },
        { id: "pim", name: "Pim Boonma", shift: null },
      ],
      more: false,
    }));
    const submit = saved();
    registerTestMutation(hrRefs.submitRequest, submit);
    show("?kind=swap");
    tap(/30 Dec/);
    expect(screen.getByText("Choose who to swap with")).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: /Pim Boonma/ }));
    expect(screen.getByText("Pim B.")).toBeVisible();
    write("Doctor");
    fireEvent.click(send());
    expect(await screen.findByText("Sent. Waiting for Pim B.")).toBeVisible();
    expect(submit.mock.calls[0]![0].details).toEqual({
      kind: "SHIFT_SWAP",
      date: "2026-12-30",
      colleagueEmployeeId: "pim",
    });
  });

  it("says why somebody without a named shift cannot swap", () => {
    answer("hr/requestForm:swapChoices", () => ({
      ok: true,
      reason: "SWAP_SHIFT_REQUIRED",
      own: null,
      people: [],
      more: false,
    }));
    show("?kind=swap");
    tap(/30 Dec/);
    write("Doctor");
    expect(screen.getByText(/Both need a named shift/)).toBeVisible();
    expect(
      screen.queryByRole("radiogroup", { name: "Swap with" }),
    ).not.toBeInTheDocument();
    expect(send()).toBeDisabled();
  });
});

it("refuses a file it cannot take before sending anything", () => {
  const begin = registerTestMutation(hrRefs.beginUpload, vi.fn());
  show();
  fireEvent.change(
    document.querySelector<HTMLInputElement>('input[type="file"]')!,
    { target: { files: [new File(["x"], "a.txt", { type: "text/plain" })] } },
  );
  expect(
    screen.getByText("Only JPG, PNG and PDF files can be attached"),
  ).toBeVisible();
  expect(begin).not.toHaveBeenCalled();
});
