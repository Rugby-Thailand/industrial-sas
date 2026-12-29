import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  access,
  assigned,
  deferred,
  here,
  MORNING,
  NIGHT,
  openScreen,
  startRoster,
  traverse,
  type Command,
  type RosterServer,
} from "@tests/fixtures/hr-shifts";

import { hrRefs } from "@/lib/convex/hrApi";

import { HrShiftsScreen } from "./ShiftsScreen";

let server: RosterServer;
let stop: () => void;
beforeEach(() => {
  ({ server, stop } = startRoster());
});
afterEach(() => stop());

/** The week of 28 December runs into January. */
const TWO_MONTHS = "/en/hr/shifts?week=2026-12-28";
const open = (url = "/en/hr/shifts?week=2027-01-04") =>
  openScreen(HrShiftsScreen, url);
const day = (name: string, date: string) =>
  screen.getByRole("button", { name: new RegExp(`^${name}, \\w+ ${date},`) });
const chosen = () =>
  within(screen.getByRole("table"))
    .queryAllByRole("button", { pressed: true })
    .map((button) =>
      button.getAttribute("aria-label")!.split(", ")[1]!.replace(/^\w+ /u, ""),
    );
const bar = () => screen.getByRole("group", { name: "Set the shift" });
const set = (choice: string) =>
  fireEvent.click(within(bar()).getByRole("button", { name: choice }));
const undo = () =>
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
const sent = () =>
  server.sent.map(({ action, cells }) => [
    action.kind,
    cells.map((cell) => `${cell.employeeId} ${cell.date}`),
  ]);

it("names the workplace choice for a screen reader", () => {
  Object.assign(access(), {
    sites: [
      { id: "w1", code: "HQ", name: "Head office" },
      { id: "w2", code: "RY", name: "Rayong" },
    ],
  });
  open();
  expect(screen.getByRole("combobox", { name: "Workplace" })).toHaveTextContent(
    "HQ · Head office",
  );
});

describe("choosing and setting", () => {
  it("tapped days get a shift at once, and Undo gives them back", async () => {
    open();
    fireEvent.click(day("Somchai Kaew", "4 January"));
    fireEvent.click(day("Somchai Kaew", "6 January"));
    expect(within(bar()).getByRole("status")).toHaveTextContent("2 days");
    set("Night");
    expect(await screen.findByText("1 person planned")).toBeVisible();
    expect(server.sent[0]).toMatchObject({
      warehouseId: "w1",
      action: { kind: "SHIFT", shiftId: "s-pm", expectedShiftVersion: 1 },
      cells: [
        { employeeId: "e1", date: "2027-01-04", expectedRevision: 0 },
        { employeeId: "e1", date: "2027-01-06", expectedRevision: 0 },
      ],
    });
    // The message can be there a moment before the choice is let go.
    await waitFor(() =>
      expect(
        screen.queryByRole("group", { name: "Set the shift" }),
      ).not.toBeInTheDocument(),
    );
    expect(day("Somchai Kaew", "4 January")).toHaveAccessibleName(
      "Somchai Kaew, Monday 4 January, Night 20:00–05:00",
    );

    undo();
    expect(await screen.findByText("Undone")).toBeVisible();
    expect(server.sent[1]).toMatchObject({
      action: { kind: "CLEAR" },
      cells: [
        { employeeId: "e1", date: "2027-01-04", expectedRevision: 1 },
        { employeeId: "e1", date: "2027-01-06", expectedRevision: 1 },
      ],
    });
    expect(day("Somchai Kaew", "4 January")).toHaveAccessibleName(
      "Somchai Kaew, Monday 4 January, Morning 08:00–17:00",
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("a name chooses that person's working days, and a second tap lets them go", () => {
    open();
    const name = screen.getByRole("button", {
      name: "Choose the working days of Malee Srisuk",
    });
    fireEvent.click(name);
    expect(chosen()).toEqual([
      "4 January",
      "5 January",
      "6 January",
      "7 January",
      "8 January",
    ]);
    fireEvent.click(name);
    expect(chosen()).toEqual([]);
  });

  it("a date chooses everybody who can be changed", async () => {
    server.day("e2", "2027-01-05", { lock: "PERIOD_CLOSED" });
    server.people.push({ id: "e3", code: "E003", displayName: "Nok Dee" });
    open();
    fireEvent.click(
      screen.getByRole("button", { name: "Choose everybody on Tue 5 Jan" }),
    );
    set("Off");
    await screen.findByText("2 people planned");
    expect(sent()).toEqual([["OFF", ["e1 2027-01-05", "e3 2027-01-05"]]]);
  });

  it("Usual clears a day back to the weekly hours", async () => {
    server.day("e1", "2027-01-04", {
      assignment: { kind: "OFF" },
      revision: 4,
    });
    open();
    fireEvent.click(day("Somchai Kaew", "4 January"));
    set("Usual");
    await screen.findByText("1 person planned");
    expect(server.sent[0]).toMatchObject({
      action: { kind: "CLEAR" },
      cells: [{ date: "2027-01-04", expectedRevision: 4 }],
    });
    expect(day("Somchai Kaew", "4 January")).toHaveAccessibleName(
      /Morning 08:00–17:00$/,
    );
  });

  it("does not offer a shift that is switched off, and says when there is none", async () => {
    server.shifts = [{ ...MORNING, status: "INACTIVE" }];
    open();
    fireEvent.click(day("Somchai Kaew", "4 January"));
    expect(
      within(bar())
        .getAllByRole("button")
        .map((button) => button.textContent || button.ariaLabel),
    ).toEqual(["Clear the days", "Off", "Usual"]);
    expect(
      within(bar()).getByRole("link", { name: "Add a shift" }),
    ).toHaveAttribute("href", "/hr/settings/shifts");
  });

  it("puts more than four shifts behind one button", () => {
    server.shifts = ["01", "02", "03", "04", "05"].map((code, index) => ({
      ...MORNING,
      id: `s${code}`,
      code,
      name: `Shift ${code}`,
      startTime: `0${4 + index}:00`,
    }));
    open();
    fireEvent.click(day("Somchai Kaew", "4 January"));
    expect(
      within(bar()).getByRole("button", { name: "Shift 03" }),
    ).toBeVisible();
    expect(
      within(bar()).queryByRole("button", { name: "Shift 04" }),
    ).toBeNull();
    expect(
      within(bar()).getByRole("button", { name: "More shifts" }),
    ).toBeVisible();
  });
});

describe("a day that is locked", () => {
  it.each([
    ["PERIOD_CLOSED", "The time period is closed. Reopen it first."],
    ["FROZEN", "The plan was fixed when the period was closed."],
    ["LEAVE_CLAIMED", "On leave. Change the leave first."],
    ["NOT_EMPLOYED", "Not employed on this day."],
    ["EMPLOYEE_SITE_MISMATCH", "Works at another workplace on this day."],
    ["EMPLOYEE_INACTIVE", "This employee record is switched off."],
  ] as const)("%s says why and is not chosen", (lock, reason) => {
    server.day("e1", "2027-01-04", { lock });
    open();
    const locked = day("Somchai Kaew", "4 January");
    expect(locked).toHaveAccessibleName(new RegExp(`${reason}$`));
    expect(locked).not.toHaveAttribute("aria-pressed");
    fireEvent.click(locked);
    const message = screen.getByRole("status");
    expect(message).toHaveTextContent(`Somchai K. · Mon 4 Jan${reason}`);
    expect(chosen()).toEqual([]);
    // Choosing a day that can be changed takes the message away.
    fireEvent.click(day("Somchai Kaew", "5 January"));
    expect(screen.queryByText(reason)).toBeNull();
    expect(chosen()).toEqual(["5 January"]);
  });

  it("a company holiday says no shift can be set on it", () => {
    server.holidays.set("2027-01-04", "New Year");
    open();
    fireEvent.click(day("Somchai Kaew", "4 January"));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Holiday, New Year. No shift can be set.",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Choose everybody on Mon 4 Jan" }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nobody can be changed on Mon 4 Jan",
    );
    expect(chosen()).toEqual([]);
  });

  it("a chosen day that is locked by somebody else is no longer chosen", async () => {
    open();
    fireEvent.click(day("Somchai Kaew", "4 January"));
    fireEvent.click(day("Somchai Kaew", "5 January"));
    await server.publish(() =>
      server.day("e1", "2027-01-04", { lock: "LEAVE_CLAIMED" }),
    );
    expect(chosen()).toEqual(["5 January"]);
    set("Night");
    await screen.findByText("1 person planned");
    expect(sent()).toEqual([["SHIFT", ["e1 2027-01-05"]]]);
  });
});

describe("a week across two months", () => {
  it("sends one command per month", async () => {
    open(TWO_MONTHS);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Choose the working days of Somchai Kaew",
      }),
    );
    set("Night");
    await screen.findByText("1 person planned");
    expect(sent()).toEqual([
      [
        "SHIFT",
        ["e1 2026-12-28", "e1 2026-12-29", "e1 2026-12-30", "e1 2026-12-31"],
      ],
      ["SHIFT", ["e1 2027-01-01"]],
    ]);
  });

  it("keeps the days of a refused second month and says which one was saved", async () => {
    server.accept(hrRefs.assignRoster, (command: Command) =>
      command.cells[0]!.date.startsWith("2027")
        ? { written: false, error: { code: "PERIOD_CLOSED" } }
        : server.assign(command),
    );
    open(TWO_MONTHS);
    fireEvent.click(day("Somchai Kaew", "31 December"));
    fireEvent.click(day("Somchai Kaew", "1 January"));
    set("Night");
    const problem = await screen.findByRole("alert");
    expect(problem).toHaveTextContent(
      "December is saved. January is not.A selected date is in a closed period; its roster cannot change.",
    );
    expect(chosen()).toEqual(["1 January"]);
    // What was saved can still be taken back.
    undo();
    await screen.findByText("Undone");
    expect(server.sent.at(-1)).toMatchObject({
      action: { kind: "CLEAR" },
      cells: [{ date: "2026-12-31", expectedRevision: 1 }],
    });
  });

  it("goes on with the second month after a lost answer was asked for again", async () => {
    const answers = [
      () => {
        throw new Error("connection lost");
      },
    ];
    server.accept(hrRefs.assignRoster, (command: Command) => {
      const fail = answers.shift();
      return fail ? fail() : server.assign(command);
    });
    open(TWO_MONTHS);
    fireEvent.click(day("Somchai Kaew", "31 December"));
    fireEvent.click(day("Somchai Kaew", "1 January"));
    set("Night");
    const retry = await screen.findByRole("button", {
      name: "Try again safely",
    });
    // Until then nothing else can be sent.
    expect(within(bar()).getByRole("button", { name: "Off" })).toBeDisabled();
    fireEvent.click(retry);
    await screen.findByText("1 person planned");
    const requests = server
      .callsTo(hrRefs.assignRoster)
      .map((args) => args.requestId);
    expect(requests).toHaveLength(3);
    expect(requests[1]).toBe(requests[0]);
    expect(requests[2]).not.toBe(requests[0]);
    expect(chosen()).toEqual([]);
  });
});

describe("somebody else at the same time", () => {
  it("a refused change keeps the days and is sent with what they are now", async () => {
    server.accept(hrRefs.assignRoster, (command: Command) => {
      if (server.sent.length === 0)
        server.day("e1", "2027-01-04", {
          revision: 7,
          assignment: { kind: "OFF" },
        });
      return server.assign(command);
    });
    open();
    fireEvent.click(day("Somchai Kaew", "4 January"));
    set("Night");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Somebody changed these days first. Look again, then set the shift.",
    );
    expect(chosen()).toEqual(["4 January"]);
    expect(day("Somchai Kaew", "4 January")).toHaveAccessibleName(/Off$/);
    set("Night");
    await screen.findByText("1 person planned");
    expect(server.sent.at(-1)!.cells).toEqual([
      { employeeId: "e1", date: "2027-01-04", expectedRevision: 7 },
    ]);
  });

  it("a day keeps the revision it had when it was chosen", async () => {
    open();
    fireEvent.click(day("Somchai Kaew", "4 January"));
    await server.publish(() => server.day("e1", "2027-01-04", { revision: 3 }));
    expect(chosen()).toEqual(["4 January"]);
    set("Night");
    await screen.findByRole("alert");
    expect(server.sent[0]!.cells[0]!.expectedRevision).toBe(0);
  });

  it("Undo groups the days by what they were, and names the ones it leaves", async () => {
    const old = {
      ...MORNING,
      id: "s-old",
      code: "OLD",
      name: "Old",
      version: 1,
    };
    server.shifts = [MORNING, NIGHT, old];
    server.day("e1", "2027-01-04", { assignment: assigned(MORNING) });
    server.day("e1", "2027-01-05", { assignment: { kind: "OFF" } });
    server.day("e1", "2027-01-07", { assignment: assigned(old) });
    open();
    for (const date of ["4", "5", "6", "7", "8"])
      fireEvent.click(day("Somchai Kaew", `${date} January`));
    set("Night");
    await screen.findByText("1 person planned");
    // Meanwhile one day changes again and the old shift is edited.
    await server.publish(() => {
      server.day("e1", "2027-01-08", { revision: 2 });
      server.shifts = [MORNING, NIGHT, { ...old, version: 2 }];
    });
    undo();
    const message = await screen.findByText("Undone");
    expect(sent().slice(1)).toEqual([
      ["CLEAR", ["e1 2027-01-06"]],
      ["OFF", ["e1 2027-01-05"]],
      ["SHIFT", ["e1 2027-01-04"]],
    ]);
    const left = message.closest("[role=status]") as HTMLElement;
    expect(left).toHaveTextContent("2 days were left as they are");
    expect(
      within(left)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Somchai K. · Thu 7 Jan · the old shift was edited or switched off",
      "Somchai K. · Fri 8 Jan · somebody changed it since",
    ]);
  });

  it("Undo leaves only the day the server refuses", async () => {
    open();
    for (const date of ["4", "5"])
      fireEvent.click(day("Somchai Kaew", `${date} January`));
    set("Night");
    await screen.findByText("1 person planned");
    // Changed since, and this screen has not heard of it yet.
    server.day("e1", "2027-01-04", { revision: 9 });
    undo();
    await screen.findByText("Undone");
    expect(sent().slice(1)).toEqual([
      ["CLEAR", ["e1 2027-01-04", "e1 2027-01-05"]],
      ["CLEAR", ["e1 2027-01-05"]],
    ]);
    expect(
      screen.getByText("Somchai K. · Mon 4 Jan · somebody changed it since"),
    ).toBeVisible();
  });
});

describe("a worked day", () => {
  const plan = (start: string, end: string, endsNextDay = false) => ({
    kind: "SCHEDULED",
    startTime: start,
    endTime: end,
    endsNextDay,
  });
  const preview = (over: object = {}) => ({
    ok: true,
    complete: true,
    recorded: 1,
    changed: 1,
    items: [
      { before: plan("08:00", "17:00"), after: plan("20:00", "05:00", true) },
    ],
    skippedItems: [],
    ...over,
  });
  beforeEach(() => {
    server.day("e1", "2026-12-21", { lock: "RECORDED" });
  });
  const correct = async () => {
    open("/en/hr/shifts");
    fireEvent.click(day("Somchai Kaew", "21 December"));
    return await screen.findByRole("dialog", {
      name: "Somchai K. · Mon 21 Dec",
    });
  };

  it("is corrected after HR sees the result and gives a reason", async () => {
    server.answer(
      hrRefs.previewRecalculation,
      (args: { action: { kind: string } }) =>
        args.action.kind === "SHIFT"
          ? preview()
          : preview({ changed: 0, items: [] }),
    );
    server.accept(hrRefs.applyRecalculation, { written: true, changed: 1 });
    const dialog = await correct();
    const apply = within(dialog).getByRole("button", {
      name: "Calculate again",
    });
    expect(apply).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("radio", { name: /Night/ }));
    expect(
      within(dialog).getByText("Calculate Somchai K. again as Night?"),
    ).toBeVisible();
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "BeforeMorning08:00–17:00AfterNight20:00–05:00",
    );
    const reason = within(dialog).getByLabelText(/^Reason/);
    fireEvent.change(reason, { target: { value: "  " } });
    expect(apply).toBeDisabled();
    fireEvent.change(reason, { target: { value: "Swapped by phone" } });
    fireEvent.click(apply);
    expect(await screen.findByText("1 day calculated again")).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.callsTo(hrRefs.applyRecalculation)).toEqual([
      expect.objectContaining({
        warehouseId: "w1",
        employeeIds: ["e1"],
        from: "2026-12-21",
        to: "2026-12-21",
        action: { kind: "SHIFT", shiftId: "s-pm", expectedShiftVersion: 1 },
        reason: "Swapped by phone",
        confirmRetroactive: true,
        expectedChanged: 1,
      }),
    ]);
    // The correction left no step behind.
    await waitFor(() => expect(here()).toBe("/en/hr/shifts"));
    await traverse("back");
    await waitFor(() => expect(here()).toBe("/en/hr/today"));
  });

  it("says when the shift changes nothing", async () => {
    server.answer(
      hrRefs.previewRecalculation,
      preview({ changed: 0, items: [] }),
    );
    const dialog = await correct();
    fireEvent.click(within(dialog).getByRole("radio", { name: /Morning/ }));
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Nothing changes. Choose another shift.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Calculate again" }),
    ).toBeDisabled();
  });

  it("offers no shifts when something else holds the day, and says what", async () => {
    server.answer(
      hrRefs.previewRecalculation,
      preview({
        changed: 0,
        items: [],
        skippedItems: [{ code: "DAY_ALREADY_REVIEWED" }],
      }),
    );
    const dialog = await correct();
    expect(dialog).toHaveTextContent("Somebody already reviewed this day.");
    expect(within(dialog).queryByRole("radio")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("the week on screen", () => {
  it("asks for one week of everybody, and moves week by week in the link", async () => {
    open("/en/hr/shifts?keep=1#grid");
    expect(server.asked.at(-1)).toEqual({
      warehouseId: "w1",
      from: "2026-12-21",
      to: "2026-12-27",
      pageSize: 50,
    });
    fireEvent.click(day("Somchai Kaew", "24 December"));
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    await waitFor(() =>
      expect(here()).toBe("/en/hr/shifts?keep=1&week=2026-12-28#grid"),
    );
    expect(chosen()).toEqual([]);
    expect(
      screen.getByRole("button", {
        name: "28 Dec – 3 Jan. Choose another week",
      }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Week before" }));
    await waitFor(() => expect(here()).toBe("/en/hr/shifts?keep=1#grid"));
  });

  it("reads any day of a week as that week", () => {
    open("/en/hr/shifts?week=2027-01-01");
    expect(server.asked.at(-1)).toMatchObject({
      from: "2026-12-28",
      to: "2027-01-03",
    });
  });

  it("keeps the last week in place but out of reach while the next one loads", async () => {
    open();
    server.answer(hrRefs.roster, () => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    await waitFor(() =>
      expect(
        day("Somchai Kaew", "4 January").closest("[inert]"),
      ).not.toBeNull(),
    );
    expect(
      screen.getByRole("button", { name: "Repeat a pattern" }),
    ).toBeDisabled();
  });

  it("counts people per shift when everybody is on the page", async () => {
    server.day("e2", "2027-01-05", { lock: "LEAVE_CLAIMED" });
    open();
    const counts = (name: string) =>
      within(screen.getByRole("rowheader", { name }).closest("tr")!)
        .getAllByRole("cell")
        .map((cell) => cell.textContent!.replace("–", ""));
    expect(counts("Morning")).toEqual(["2", "1", "2", "2", "2", "0", "0"]);
    expect(counts("Night")).toEqual(["0", "0", "0", "0", "0", "0", "0"]);
    fireEvent.click(day("Somchai Kaew", "4 January"));
    set("Night");
    await screen.findByText("1 person planned");
    expect(counts("Morning")[0]).toBe("1");
    expect(counts("Night")[0]).toBe("1");
  });

  it("hides the counts and offers search and pages when not everybody fits", async () => {
    server.pageSize = 1;
    open();
    expect(screen.queryByRole("rowheader", { name: "Night" })).toBeNull();
    expect(
      screen.getByText("Choose a department to see people per shift"),
    ).toBeVisible();
    fireEvent.click(day("Somchai Kaew", "4 January"));
    const pages = screen.getByRole("navigation", {
      name: "Roster employee pages",
    });
    fireEvent.click(within(pages).getByRole("button", { name: "Next page" }));
    expect(
      await screen.findByRole("button", {
        name: "Choose the working days of Malee Srisuk",
      }),
    ).toBeVisible();
    // Undo and the counts speak of the page on screen, so nothing is carried.
    expect(chosen()).toEqual([]);
    fireEvent.click(
      screen.getByRole("button", { name: "Employee code or name" }),
    );
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Employee code or name" }),
      { target: { value: "somchai" } },
    );
    await waitFor(() =>
      expect(server.asked.at(-1)).toMatchObject({ search: "somchai" }),
    );
    // One person found is not everybody.
    expect(screen.queryByRole("rowheader", { name: "Night" })).toBeNull();
  });

  it("is for people who plan shifts", () => {
    access().permissions = ["hr.self.access"];
    open();
    expect(screen.queryByRole("table")).toBeNull();
    expect(server.asked).toEqual([]);
  });
});

describe("Back", () => {
  it("lets go of the chosen days first, then leaves with locale, query and hash", async () => {
    open("/en/hr/shifts?keep=1#grid");
    fireEvent.click(day("Somchai Kaew", "24 December"));
    fireEvent.click(day("Somchai Kaew", "25 December"));
    await traverse("back");
    await waitFor(() => expect(chosen()).toEqual([]));
    expect(here()).toBe("/en/hr/shifts?keep=1#grid");
    await traverse("back");
    await waitFor(() => expect(here()).toBe("/en/hr/today"));
  });

  it("goes to the page before in one step after the days were cleared", async () => {
    open("/en/hr/shifts?keep=1#grid");
    fireEvent.click(day("Somchai Kaew", "24 December"));
    fireEvent.click(screen.getByRole("button", { name: "Clear the days" }));
    await waitFor(() => expect(here()).toBe("/en/hr/shifts?keep=1#grid"));
    expect(chosen()).toEqual([]);
    fireEvent.click(day("Somchai Kaew", "24 December"));
    fireEvent.keyDown(day("Somchai Kaew", "24 December"), { key: "Escape" });
    await waitFor(() => expect(here()).toBe("/en/hr/shifts?keep=1#grid"));
    expect(chosen()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(here()).toBe("/en/hr/today"));
  });

  it("waits for a change that is being saved", async () => {
    const pending = deferred();
    server.accept(hrRefs.assignRoster, () => pending.promise);
    open("/en/hr/shifts#grid");
    fireEvent.click(day("Somchai Kaew", "24 December"));
    set("Off");
    expect(await screen.findByText("Saving…")).toBeVisible();
    expect(within(bar()).getByRole("button", { name: "Off" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next week" })).toBeDisabled();
    fireEvent.click(day("Somchai Kaew", "25 December"));
    expect(chosen()).toEqual(["24 December"]);
    await traverse("back");
    expect(chosen()).toEqual(["24 December"]);
    await act(async () =>
      pending.resolve({
        written: true,
        documentId: "roster",
        cells: [{ employeeId: "e1", date: "2026-12-24", revision: 1 }],
      }),
    );
    await screen.findByText("1 person planned");
    await waitFor(() => expect(here()).toBe("/en/hr/shifts#grid"));
    await traverse("back");
    await waitFor(() => expect(here()).toBe("/en/hr/today"));
  });
});
