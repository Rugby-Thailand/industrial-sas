import { describe, expect, it } from "vitest";

import type { Assignment, RosterCell, RosterPerson, ShiftRow } from "./types";
import {
  commandsFor,
  countPeople,
  daysOfPerson,
  letteringOf,
  letterOf,
  markOf,
  peopleOnDate,
  pickedOf,
  rowNames,
  shiftKind,
  shortName,
  stillOpen,
  toggleDays,
  undoCommands,
  weekStart,
  type Changed,
  type Selection,
} from "./weekModel";

const shift = (over: Partial<ShiftRow> = {}): ShiftRow => ({
  id: "am",
  code: "AM",
  name: "Morning",
  color: "sky",
  status: "ACTIVE",
  startTime: "08:00",
  endTime: "17:00",
  endsNextDay: false,
  breakMinutes: 60,
  version: 1,
  ...over,
});
const night = shift({
  id: "pm",
  code: "PM",
  name: "Night",
  startTime: "20:00",
  endTime: "05:00",
  endsNextDay: true,
});
const asAssignment = (row: ShiftRow): Assignment => ({
  kind: "SHIFT",
  shiftId: row.id,
  code: row.code,
  name: row.name,
  color: row.color,
  version: row.version,
  startTime: row.startTime,
  endTime: row.endTime,
  endsNextDay: row.endsNextDay,
});
const cell = (date: string, over: Partial<RosterCell> = {}): RosterCell => ({
  date,
  revision: 0,
  assignment: null,
  plan: {
    kind: "SCHEDULED",
    startTime: "08:00",
    endTime: "17:00",
    endsNextDay: false,
  },
  recorded: false,
  lock: null,
  ...over,
});
const off = { kind: "NONWORKING", reason: "UNSCHEDULED" } as const;
const person = (
  id: string,
  cells: readonly RosterCell[],
  displayName = id,
): RosterPerson => ({
  id,
  code: id.toUpperCase(),
  displayName,
  status: "ACTIVE",
  departmentName: null,
  cells,
});

describe("the week", () => {
  it.each([
    ["2026-12-28", "2026-12-28"],
    ["2027-01-03", "2026-12-28"],
    ["2028-02-29", "2028-02-28"],
    ["2026-02-30", null],
    ["2026-1-5", null],
    ["", null],
  ])("%s is in the week of %s", (date, monday) => {
    expect(weekStart(date)).toBe(monday);
  });
});

describe("what a day reads as", () => {
  const shifts = [shift(), night];
  it("reads weekly hours equal to a shift as that shift", () => {
    expect(markOf(cell("2026-12-28"), shifts)).toMatchObject({
      kind: "SHIFT",
      shift: { code: "AM" },
    });
    expect(
      markOf(
        cell("2026-12-28", {
          plan: { kind: "SCHEDULED", startTime: "09:00", endTime: "18:00" },
        }),
        shifts,
      ),
    ).toEqual({
      kind: "USUAL",
      hours: { startTime: "09:00", endTime: "18:00", endsNextDay: false },
    });
  });
  it("keeps the shift a day was set to after that shift was edited", () => {
    const before = asAssignment(shift({ startTime: "07:00" }));
    const mark = markOf(
      cell("2026-12-28", {
        assignment: before,
        plan: {
          kind: "SCHEDULED",
          startTime: "07:00",
          endTime: "17:00",
          endsNextDay: false,
        },
      }),
      shifts,
    );
    expect(mark).toMatchObject({
      kind: "SHIFT",
      shift: { startTime: "07:00" },
    });
  });
  it("shows leave, a holiday and a day outside the job as such", () => {
    expect(
      markOf(cell("2026-12-28", { lock: "LEAVE_CLAIMED" }), shifts),
    ).toEqual({ kind: "LEAVE" });
    expect(
      markOf(
        cell("2026-12-28", {
          plan: {
            kind: "NONWORKING",
            reason: "HOLIDAY",
            holidayName: "New Year",
          },
        }),
        shifts,
      ),
    ).toEqual({ kind: "HOLIDAY", name: "New Year" });
    expect(
      markOf(cell("2026-12-28", { lock: "NOT_EMPLOYED" }), shifts),
    ).toEqual({ kind: "NONE" });
    expect(markOf(cell("2026-12-28", { plan: off }), shifts)).toEqual({
      kind: "OFF",
    });
  });
  it.each([
    ["03:59", "NIGHT"],
    ["04:00", "MORNING"],
    ["11:59", "MORNING"],
    ["12:00", "AFTERNOON"],
    ["17:59", "AFTERNOON"],
    ["18:00", "NIGHT"],
  ])("a shift from %s is drawn as %s", (startTime, kind) => {
    expect(shiftKind(startTime)).toBe(kind);
  });
});

describe("codes beside icons", () => {
  it("writes the code only when one icon stands for several shifts", () => {
    const early = shift({ id: "early", code: "A1", startTime: "06:00" });
    const mark = { kind: "SHIFT", shift: shift() } as const;
    expect(letterOf(mark, letteringOf([], [shift(), night]))).toBeNull();
    const several = letteringOf([], [shift(), early, night]);
    expect(letterOf(mark, several)).toBe("AM");
    expect(letterOf({ kind: "SHIFT", shift: night }, several)).toBeNull();
  });
  it("counts a shift that was switched off while a day still shows it", () => {
    const old = shift({ id: "old", code: "OLD", status: "INACTIVE" });
    const marks = [{ kind: "SHIFT", shift: old }] as const;
    expect(letterOf(marks[0], letteringOf(marks, [shift(), old, night]))).toBe(
      "OLD",
    );
  });
  it("tells usual hours apart by their start, and from a shift by its code", () => {
    const usual = (startTime: string) =>
      ({
        kind: "USUAL",
        hours: { startTime, endTime: "18:00", endsNextDay: false },
      }) as const;
    const one = letteringOf([usual("09:00")], [shift()]);
    expect(letterOf(usual("09:00"), one)).toBeNull();
    expect(letterOf({ kind: "SHIFT", shift: shift() }, one)).toBe("AM");
    const two = letteringOf([usual("09:00"), usual("10:00")], [shift()]);
    expect(letterOf(usual("10:00"), two)).toBe("10:00");
  });
});

describe("names", () => {
  it.each([
    ["สมชาย แก้วใส", "สมชาย ก."],
    ["มาลี เกตุแก้ว", "มาลี ก."],
    ["Somchai van kaew", "Somchai K."],
    ["Malee", "Malee"],
    ["วิภา (ฝ้าย) ศรีสุข", "วิภา ศ."],
    ["Nok 2", "Nok 2"],
  ])("%s is written %s", (name, short) => {
    expect(shortName(name)).toBe(short);
  });
  it("adds the employee code when two people would read the same", () => {
    const names = rowNames([
      person("e1", [], "สมชาย แก้วใส"),
      person("e2", [], "สมชาย กล้าหาญ"),
      person("e3", [], "มาลี ศรีสุข"),
    ]);
    expect(names.get("e1")).toEqual({ name: "สมชาย ก.", code: "E1" });
    expect(names.get("e2")).toEqual({ name: "สมชาย ก.", code: "E2" });
    expect(names.get("e3")).toEqual({ name: "มาลี ศ." });
  });
});

describe("choosing", () => {
  const worker = person("e1", [
    cell("2026-12-28"),
    cell("2026-12-29", { lock: "LEAVE_CLAIMED" }),
    cell("2026-12-30", { plan: off }),
  ]);
  it("a name means the working days that can be changed", () => {
    expect(daysOfPerson(worker).map((day) => day.date)).toEqual(["2026-12-28"]);
  });
  it("a name with no working day means every day that can be changed", () => {
    const resting = person("e2", [
      cell("2026-12-28", { plan: off }),
      cell("2026-12-29", { plan: off, lock: "PERIOD_CLOSED" }),
    ]);
    expect(daysOfPerson(resting).map((day) => day.date)).toEqual([
      "2026-12-28",
    ]);
  });
  it("a date means everybody it can be changed for", () => {
    const other = person("e2", [cell("2026-12-29")]);
    expect(
      peopleOnDate([worker, other], "2026-12-29").map((day) => day.employeeId),
    ).toEqual(["e2"]);
  });
  it("adds what is missing, and takes the days out when all are chosen", () => {
    const [monday, , wednesday] = worker.cells.map((day) =>
      pickedOf("e1", day),
    );
    const one = toggleDays(new Map(), [monday!]);
    const both = toggleDays(one, [monday!, wednesday!]);
    expect([...both.keys()]).toEqual(["e1:2026-12-28", "e1:2026-12-30"]);
    expect(toggleDays(both, [monday!, wednesday!]).size).toBe(0);
  });
  it("lets go of a day that was locked since, and of no day on another page", () => {
    const chosen: Selection = toggleDays(new Map(), [
      pickedOf("e1", cell("2026-12-29")),
      pickedOf("e9", cell("2026-12-29")),
    ]);
    expect([...stillOpen(chosen, [worker]).keys()]).toEqual(["e9:2026-12-29"]);
  });
});

describe("commands", () => {
  const picked = (employeeId: string, date: string, revision = 0) =>
    pickedOf(employeeId, cell(date, { revision }));
  it("sends the days of each month apart, the earlier month first", () => {
    expect(
      commandsFor({ kind: "OFF" }, [
        picked("e1", "2027-01-01", 4),
        picked("e1", "2026-12-31", 2),
      ]),
    ).toEqual([
      {
        action: { kind: "OFF" },
        cells: [{ employeeId: "e1", date: "2026-12-31", expectedRevision: 2 }],
      },
      {
        action: { kind: "OFF" },
        cells: [{ employeeId: "e1", date: "2027-01-01", expectedRevision: 4 }],
      },
    ]);
  });

  const changed = (
    employeeId: string,
    date: string,
    before: Assignment,
    after = 1,
  ): Changed => ({ employeeId, date, before, revision: after - 1, after });
  it("undoes by what each day was before, and leaves what was changed since", () => {
    const people = [
      person("e1", [
        cell("2026-12-28", { revision: 1 }),
        cell("2026-12-29", { revision: 1 }),
        cell("2026-12-30", { revision: 1 }),
        cell("2026-12-31", { revision: 2 }),
      ]),
    ];
    const { commands, left } = undoCommands(
      [
        changed("e1", "2026-12-28", asAssignment(shift())),
        changed("e1", "2026-12-29", null),
        changed("e1", "2026-12-30", { kind: "OFF" }),
        changed("e1", "2026-12-31", null),
        changed("e1", "2027-01-01", null),
      ],
      people,
      [shift(), night],
    );
    expect(left).toEqual([
      { employeeId: "e1", date: "2026-12-31", why: "CHANGED" },
    ]);
    expect(
      commands.map(({ action, cells }) => [
        action.kind,
        cells.map((day) => day.date),
      ]),
    ).toEqual([
      ["CLEAR", ["2026-12-29"]],
      ["OFF", ["2026-12-30"]],
      ["SHIFT", ["2026-12-28"]],
      ["CLEAR", ["2027-01-01"]],
    ]);
    expect(commands[2]!.action).toEqual({
      kind: "SHIFT",
      shiftId: "am",
      expectedShiftVersion: 1,
    });
    expect(commands[0]!.cells[0]!.expectedRevision).toBe(1);
  });
  it.each([
    ["edited", [shift({ version: 2 })]],
    ["switched off", [shift({ status: "INACTIVE" })]],
    ["gone", []],
  ])("leaves a day whose old shift was %s", (_why, shifts) => {
    const { commands, left } = undoCommands(
      [changed("e1", "2026-12-28", asAssignment(shift()))],
      [person("e1", [cell("2026-12-28", { revision: 1 })])],
      shifts,
    );
    expect(commands).toEqual([]);
    expect(left).toEqual([
      { employeeId: "e1", date: "2026-12-28", why: "SHIFT_EDITED" },
    ]);
  });
});

describe("people per shift", () => {
  const answer = {
    isDone: true,
    dates: [
      { date: "2026-12-28", weekday: 1 },
      { date: "2026-12-29", weekday: 2 },
    ],
    shifts: [shift(), night],
    page: [
      person("e1", [cell("2026-12-28"), cell("2026-12-29", { plan: off })]),
      person("e2", [
        cell("2026-12-28"),
        cell("2026-12-29", { lock: "LEAVE_CLAIMED" }),
      ]),
    ],
  };
  it("counts who is planned, and shows a shift nobody has", () => {
    expect(
      countPeople(answer, true)?.map(({ mark, days }) => [
        mark.kind === "SHIFT" ? mark.shift.code : mark.kind,
        days,
      ]),
    ).toEqual([
      ["AM", [2, 0]],
      ["PM", [0, 0]],
    ]);
  });
  it("counts nothing when somebody is not on the page", () => {
    expect(countPeople({ ...answer, isDone: false }, true)).toBeNull();
    expect(countPeople(answer, false)).toBeNull();
  });
});
