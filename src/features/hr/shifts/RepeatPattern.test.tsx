import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  deferred,
  here,
  MORNING,
  openScreen,
  startRoster,
  traverse,
  type RosterServer,
} from "@tests/fixtures/hr-shifts";

import { hrRefs } from "@/lib/convex/hrApi";

import { HrShiftsScreen } from "./ShiftsScreen";

let server: RosterServer;
let stop: () => void;
beforeEach(() => {
  ({ server, stop } = startRoster());
  server.people = ["Anan", "Boon", "Chai", "Dao", "Ek"].map((name, index) => ({
    id: `e${index + 1}`,
    code: `E00${index + 1}`,
    displayName: `${name} Test`,
  }));
  server.accept(hrRefs.saveShiftPattern, {
    written: true,
    documentId: "pattern-1",
  });
  server.accept(hrRefs.applyShiftPattern, { written: true, skipped: 0 });
});
afterEach(() => stop());

const WEEK = "/en/hr/shifts?week=2027-01-04";
async function openRepeat(url = WEEK) {
  openScreen(HrShiftsScreen, url);
  fireEvent.click(screen.getByRole("button", { name: "Repeat a pattern" }));
  await screen.findByRole("heading", { name: "Repeat a pattern" });
}
const crew = (letter: string) =>
  screen.getByRole("group", { name: `Crew ${letter}` });
const faces = (letter: string) =>
  within(crew(letter))
    .queryAllByRole("button")
    .map((button) => button.getAttribute("aria-label")!.split(" ")[0]);
const apply = () => screen.getByRole("button", { name: /^Use for/ });
const TWO = [
  { shiftId: "s-am" },
  { shiftId: "s-am" },
  { shiftId: "s-pm" },
  { shiftId: "s-pm" },
  {},
  {},
];

describe("a repeat", () => {
  it("saves 2-2-2, gives three crews their own start and lists the skipped leave day", async () => {
    server.accept(hrRefs.applyShiftPattern, {
      written: true,
      skipped: 3,
      skippedCells: [
        {
          employeeId: "e2",
          date: "2027-01-05",
          code: "ROSTER_DAY_LEAVE_CLAIMED",
        },
        { employeeId: "e1", date: "2027-01-08", code: "SOMETHING_NEW" },
      ],
    });
    await openRepeat();
    expect(
      screen
        .getAllByRole("radio")
        .map((radio) => [
          radio.closest("label")!.textContent,
          (radio as HTMLInputElement).checked,
        ]),
    ).toEqual([
      ["Morning 2 · Night 2 · Off 2", true],
      ["Morning 6 · Off 1", false],
      ["My own", false],
    ]);
    expect([faces("A"), faces("B"), faces("C")]).toEqual([
      ["Anan", "Dao"],
      ["Boon", "Ek"],
      ["Chai"],
    ]);
    const days = (letter: string) =>
      within(crew(letter))
        .getAllByRole("listitem")
        .slice(0, 3)
        .map((item) => item.getAttribute("title"));
    expect(days("A")).toEqual([
      "Mon 4 Jan Morning",
      "Tue 5 Jan Morning",
      "Wed 6 Jan Night",
    ]);
    expect(days("B")[0]).toBe("Mon 4 Jan Night");
    expect(days("C")[0]).toBe("Mon 4 Jan Off");
    expect(apply()).toHaveAccessibleDescription(
      "There is no Undo for this. Check the picture first.",
    );

    fireEvent.click(apply());
    const done = (await screen.findByText("5 people planned")).closest(
      "[role=status]",
    ) as HTMLElement;
    expect(server.callsTo(hrRefs.saveShiftPattern)).toEqual([
      expect.objectContaining({
        warehouseId: "w1",
        expectedVersion: 0,
        name: "Morning 2 · Night 2 · Off 2",
        status: "ACTIVE",
        slots: TWO,
      }),
    ]);
    expect(server.callsTo(hrRefs.applyShiftPattern)).toEqual([
      expect.objectContaining({
        warehouseId: "w1",
        patternId: "pattern-1",
        expectedVersion: 1,
        anchorDate: "2027-01-04",
        from: "2027-01-04",
        to: "2027-01-31",
        locked: "SKIP",
        employees: [
          { employeeId: "e1", shiftBy: 0 },
          { employeeId: "e2", shiftBy: 2 },
          { employeeId: "e3", shiftBy: 4 },
          { employeeId: "e4", shiftBy: 0 },
          { employeeId: "e5", shiftBy: 2 },
        ],
      }),
    ]);
    // Back on the week, with what was left alone and no Undo.
    expect(done).toHaveTextContent("3 locked days skipped");
    expect(
      within(done)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Boon T. · Tue 5 Jan · on leave",
      "Anan T. · Fri 8 Jan · locked",
      "and 1 more",
    ]);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    await waitFor(() => expect(here()).toBe(WEEK));
  });

  it("uses a saved cycle as it is", async () => {
    server.patterns = [
      {
        id: "p7",
        name: "Six and one",
        status: "ACTIVE",
        slots: [...Array(6).fill({ shiftId: "s-am" }), {}],
        version: 4,
      },
    ];
    await openRepeat();
    // It stands for the starting point that is the same.
    expect(
      screen.getAllByRole("radio").map((r) => r.closest("label")!.textContent),
    ).toEqual(["Six and one", "Morning 2 · Night 2 · Off 2", "My own"]);
    expect(screen.queryByRole("group", { name: "Crew B" })).toBeNull();
    fireEvent.click(apply());
    await screen.findByText("5 people planned");
    expect(server.callsTo(hrRefs.saveShiftPattern)).toEqual([]);
    expect(server.callsTo(hrRefs.applyShiftPattern)[0]).toMatchObject({
      patternId: "p7",
      expectedVersion: 4,
    });
  });

  it("switches a cycle on again that was switched off", async () => {
    server.patterns = [
      { id: "p2", name: "Old", status: "INACTIVE", slots: TWO, version: 2 },
    ];
    server.accept(hrRefs.saveShiftPattern, { written: true, documentId: "p2" });
    await openRepeat();
    fireEvent.click(apply());
    await screen.findByText("5 people planned");
    expect(server.callsTo(hrRefs.saveShiftPattern)[0]).toMatchObject({
      patternId: "p2",
      expectedVersion: 2,
      name: "Old",
      status: "ACTIVE",
    });
    expect(server.callsTo(hrRefs.applyShiftPattern)[0]).toMatchObject({
      patternId: "p2",
      expectedVersion: 3,
    });
  });

  it("takes my own cycle, tapped day by day", async () => {
    await openRepeat();
    fireEvent.click(screen.getByRole("radio", { name: "My own" }));
    fireEvent.click(screen.getByRole("button", { name: "One day less" }));
    fireEvent.click(screen.getByRole("button", { name: "Day 1, Morning" }));
    expect(screen.getByRole("button", { name: "Day 1, Night" })).toBeVisible();
    fireEvent.click(apply());
    await screen.findByText("5 people planned");
    expect(server.callsTo(hrRefs.saveShiftPattern)[0]).toMatchObject({
      name: "Night 1 · Morning 1 · Night 2 · Off 1",
      slots: [
        { shiftId: "s-pm" },
        { shiftId: "s-am" },
        { shiftId: "s-pm" },
        { shiftId: "s-pm" },
        {},
      ],
    });
  });

  it("starts next Monday when the week on screen has begun", async () => {
    await openRepeat("/en/hr/shifts");
    await waitFor(() =>
      expect(screen.getByLabelText("From")).toHaveValue("2026-12-28"),
    );
    expect(server.asked).toContainEqual(
      expect.objectContaining({ from: "2026-12-28", to: "2027-01-03" }),
    );
    fireEvent.click(apply());
    await screen.findByText("5 people planned");
    // The week it starts in is the one to look at.
    await waitFor(() => expect(here()).toBe("/en/hr/shifts?week=2026-12-28"));
  });
});

describe("crews", () => {
  it("a tap on a face goes to the next crew, then out, then in again", async () => {
    await openRepeat();
    const tap = (name: string) =>
      fireEvent.click(
        screen.getByRole("button", { name: new RegExp(`^${name} `) }),
      );
    tap("Anan");
    expect([faces("A"), faces("B")]).toEqual([["Dao"], ["Anan", "Boon", "Ek"]]);
    tap("Anan");
    tap("Anan");
    expect(
      within(screen.getByRole("group", { name: "Left out" })).getByRole(
        "button",
        { name: "Anan Test, left out. Put in crew A" },
      ),
    ).toBeVisible();
    fireEvent.click(apply());
    await screen.findByText("4 people planned");
    expect(
      (
        server.callsTo(hrRefs.applyShiftPattern)[0]!.employees as {
          employeeId: string;
        }[]
      ).map((person) => person.employeeId),
    ).toEqual(["e2", "e3", "e4", "e5"]);
  });

  it("fewer crews deal everybody again", async () => {
    await openRepeat();
    fireEvent.click(screen.getByRole("button", { name: "One crew less" }));
    expect([faces("A"), faces("B")]).toEqual([
      ["Anan", "Chai", "Ek"],
      ["Boon", "Dao"],
    ]);
    expect(screen.queryByRole("group", { name: "Crew C" })).toBeNull();
  });

  it("leaves out people whose record is switched off", async () => {
    server.people[4] = { ...server.people[4]!, status: "INACTIVE" };
    await openRepeat();
    expect(apply()).toHaveTextContent("Use for 4 people");
  });
});

describe("what stops a repeat", () => {
  it("says when the dates are wrong or too many for this many people", async () => {
    server.people = Array.from({ length: 50 }, (_, index) => ({
      id: `p${index}`,
      code: `P${index}`,
      displayName: `Person ${index}`,
    }));
    await openRepeat();
    expect(apply()).toBeEnabled();
    const last = screen.getByLabelText("To");
    fireEvent.change(last, { target: { value: "2027-02-04" } });
    expect(apply()).toBeDisabled();
    expect(apply()).toHaveAccessibleDescription(
      "50 people can repeat 31 days at a time",
    );
    fireEvent.change(last, { target: { value: "2027-01-01" } });
    expect(apply()).toHaveAccessibleDescription(
      "Choose a first and a last day",
    );
    fireEvent.change(last, { target: { value: "2027-02-03" } });
    expect(apply()).toBeEnabled();
  });

  it("asks for a shift first when there is none", async () => {
    server.shifts = [{ ...MORNING, status: "INACTIVE" }];
    await openRepeat();
    expect(
      screen.getByText("Add a shift first, then it can repeat"),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Add a shift" })).toHaveAttribute(
      "href",
      "/hr/settings/shifts",
    );
  });

  it("keeps the plan and says why when the server refuses", async () => {
    server.accept(hrRefs.applyShiftPattern, {
      written: false,
      error: { code: "SHIFT_INACTIVE" },
    });
    await openRepeat();
    fireEvent.click(apply());
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(faces("A")).toEqual(["Anan", "Dao"]);
    expect(apply()).toBeEnabled();
  });
});

describe("Back from a repeat", () => {
  it("returns to the week, and Cancel leaves no step behind", async () => {
    await openRepeat(`${WEEK}#grid`);
    await traverse("back");
    expect(await screen.findByRole("table")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Repeat a pattern" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("table")).toBeVisible();
    await waitFor(() => expect(here()).toBe(`${WEEK}#grid`));
    await traverse("back");
    await waitFor(() => expect(here()).toBe("/en/hr/today"));
  });

  it("asks before crews that were changed are lost", async () => {
    await openRepeat();
    fireEvent.click(screen.getByRole("button", { name: "One crew less" }));
    await traverse("back");
    await screen.findByRole("dialog", { name: "Discard changes?" });
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("group", { name: "Crew C" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("dialog", { name: "Discard changes?" });
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByRole("table")).toBeVisible();
    await waitFor(() => expect(here()).toBe(WEEK));
  });

  it("waits while the repeat is being saved", async () => {
    const pending = deferred();
    server.accept(hrRefs.applyShiftPattern, () => pending.promise);
    await openRepeat();
    fireEvent.click(apply());
    await waitFor(() =>
      expect(server.callsTo(hrRefs.applyShiftPattern)).toHaveLength(1),
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await traverse("back");
    expect(
      screen.getByRole("heading", { name: "Repeat a pattern" }),
    ).toBeVisible();
    await act(async () => pending.resolve({ written: true, skipped: 0 }));
    await screen.findByText("5 people planned");
    await waitFor(() => expect(here()).toBe(WEEK));
    await traverse("back");
    await waitFor(() => expect(here()).toBe("/en/hr/today"));
  });
});
