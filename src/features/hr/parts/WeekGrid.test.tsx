import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import { messagesFor } from "@/i18n/messages";

import type { RosterAnswer, RosterCell, ShiftRow } from "../shifts/types";
import {
  cellKey,
  countPeople,
  pickedOf,
  type Selection,
} from "../shifts/weekModel";
import { WeekGrid } from "./WeekGrid";

const morning: ShiftRow = {
  id: "am",
  code: "AM",
  name: "กะเช้า",
  color: "sky",
  status: "ACTIVE",
  startTime: "08:00",
  endTime: "17:00",
  endsNextDay: false,
  breakMinutes: 60,
  version: 1,
};
const early: ShiftRow = {
  ...morning,
  id: "early",
  code: "A1",
  name: "กะเช้าตรู่",
  startTime: "06:00",
  endTime: "14:00",
};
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
const answer: RosterAnswer = {
  ok: true,
  today: "2026-12-29",
  dates: [
    { date: "2026-12-28", weekday: 1 },
    { date: "2026-12-29", weekday: 2 },
    { date: "2026-12-30", weekday: 3 },
    { date: "2026-12-31", weekday: 4, holidayName: "วันสิ้นปี" },
  ],
  shifts: [morning],
  isDone: true,
  page: [
    {
      id: "e1",
      code: "E001",
      displayName: "สมชาย แก้วใส",
      status: "ACTIVE",
      departmentName: null,
      cells: [
        cell("2026-12-28", { recorded: true, lock: "RECORDED" }),
        cell("2026-12-29"),
        cell("2026-12-30", {
          plan: { kind: "NONWORKING", reason: "OFF" },
          assignment: { kind: "OFF" },
        }),
        cell("2026-12-31", {
          plan: {
            kind: "NONWORKING",
            reason: "HOLIDAY",
            holidayName: "วันสิ้นปี",
          },
        }),
      ],
    },
    {
      id: "e2",
      code: "E002",
      displayName: "มาลี ศรีสุข",
      status: "ACTIVE",
      departmentName: null,
      cells: [
        cell("2026-12-28", { lock: "LEAVE_CLAIMED" }),
        cell("2026-12-29", {
          plan: { kind: "SCHEDULED", startTime: "09:00", endTime: "18:00" },
        }),
        cell("2026-12-30", { lock: "PERIOD_CLOSED" }),
        cell("2026-12-31", {
          plan: { kind: "NONWORKING", reason: "UNSCHEDULED" },
          lock: "NOT_EMPLOYED",
        }),
      ],
    },
  ],
};

function show(
  over: Partial<Parameters<typeof WeekGrid>[0]> = {},
  locale: "th" | "en" = "th",
) {
  const heard = { onDay: vi.fn(), onPerson: vi.fn(), onDate: vi.fn() };
  const grid = (more: Partial<Parameters<typeof WeekGrid>[0]> = {}) => (
    <NextIntlClientProvider
      locale={locale}
      messages={messagesFor(locale)}
      timeZone="Asia/Bangkok"
    >
      <WeekGrid
        answer={answer}
        counts={null}
        corner="2 คน"
        week="28 – 31 ธ.ค."
        selected={new Map()}
        {...heard}
        {...over}
        {...more}
      />
    </NextIntlClientProvider>
  );
  const view = render(grid());
  return {
    ...heard,
    show: (more: Partial<Parameters<typeof WeekGrid>[0]>) =>
      view.rerender(grid(more)),
  };
}
const spots = () => screen.getAllByRole("button");

describe("what the week says aloud", () => {
  it("names the person, the day, the shift and why a day is locked", () => {
    show();
    expect(
      screen.getByRole("table", {
        name: "กะของสัปดาห์ 28 – 31 ธ.ค. ใช้ปุ่มลูกศรไปยังวันหรือชื่ออื่น",
      }),
    ).toBeVisible();
    expect(spots().map((button) => button.getAttribute("aria-label"))).toEqual([
      "เลือกทุกคนวันจันทร์ 28 ธ.ค.",
      "เลือกทุกคนวันอังคาร 29 ธ.ค.",
      "เลือกทุกคนวันพุธ 30 ธ.ค.",
      "เลือกทุกคนวันพฤหัส 31 ธ.ค.",
      "เลือกวันทำงานของ สมชาย แก้วใส",
      "กะของ สมชาย แก้วใส วันจันทร์ที่ 28 ธันวาคม กะเช้า 08:00–17:00. ทำงานไปแล้ว แตะเพื่อแก้ไข",
      "กะของ สมชาย แก้วใส วันอังคารที่ 29 ธันวาคม กะเช้า 08:00–17:00",
      "กะของ สมชาย แก้วใส วันพุธที่ 30 ธันวาคม หยุด",
      "กะของ สมชาย แก้วใส วันพฤหัสบดีที่ 31 ธันวาคม วันหยุด วันสิ้นปี ตั้งกะไม่ได้",
      "เลือกวันทำงานของ มาลี ศรีสุข",
      "กะของ มาลี ศรีสุข วันจันทร์ที่ 28 ธันวาคม ลาอยู่ ต้องแก้ใบลาก่อน",
      "กะของ มาลี ศรีสุข วันอังคารที่ 29 ธันวาคม กะประจำ 09:00–18:00",
      "กะของ มาลี ศรีสุข วันพุธที่ 30 ธันวาคม กะเช้า 08:00–17:00. งวดเวลานี้ปิดแล้ว ต้องเปิดแก้ไขงวดก่อน",
      "กะของ มาลี ศรีสุข วันพฤหัสบดีที่ 31 ธันวาคม ยังไม่เริ่มงาน หรือออกแล้วในวันนี้",
    ]);
  });

  it("says which days are chosen, and does not call a locked day a choice", () => {
    const selected: Selection = new Map([
      [cellKey("e1", "2026-12-29"), pickedOf("e1", answer.page[0]!.cells[1]!)],
    ]);
    show({ selected });
    expect(
      spots().map((button) => button.getAttribute("aria-pressed")),
    ).toEqual([
      ...[null, null, null, null],
      ...[null, null, "true", "false", null],
      ...[null, null, "false", null, null],
    ]);
  });

  it("marks today, and shows short names with the full one a pause away", () => {
    show();
    expect(
      screen.getByRole("columnheader", { current: "date" }),
    ).toHaveTextContent("29");
    const name = screen.getByRole("button", {
      name: "เลือกวันทำงานของ สมชาย แก้วใส",
    });
    expect(name).toHaveTextContent("สมชาย ก.");
    expect(name).toHaveAttribute("title", "สมชาย แก้วใส");
  });

  it("writes the short code as soon as one icon could be two shifts", () => {
    const { show: again } = show({
      answer: {
        ...answer,
        page: [{ ...answer.page[0]!, cells: answer.page[0]!.cells }],
      },
    });
    const tuesday = () => screen.getByRole("button", { name: /29 ธันวาคม/ });
    expect(tuesday()).toHaveTextContent("");
    again({
      answer: { ...answer, shifts: [early, morning], page: [answer.page[0]!] },
    });
    expect(tuesday()).toHaveTextContent("AM");
  });

  it("counts people per shift in two rows that say the shift", () => {
    show({ counts: countPeople(answer, true) });
    const rows = within(screen.getAllByRole("rowgroup").at(-1)!).getAllByRole(
      "row",
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      "กะเช้า111–0",
      "กะประจำ–01–0–0",
    ]);
  });
});

describe("the grid under a finger and the keyboard", () => {
  it("tells which day, name or date was tapped, locked days too", () => {
    const heard = show();
    fireEvent.click(spots()[5]!);
    expect(heard.onDay).toHaveBeenLastCalledWith(
      answer.page[0],
      answer.page[0]!.cells[0],
    );
    fireEvent.click(spots()[9]!);
    expect(heard.onPerson).toHaveBeenLastCalledWith(answer.page[1]);
    fireEvent.click(spots()[3]!);
    expect(heard.onDate).toHaveBeenLastCalledWith("2026-12-31");
  });

  it("is one tab stop, and arrow keys go between days, names and dates", () => {
    show();
    const all = spots();
    const at = (row: number, column: number) =>
      row === 0 ? all[column - 1]! : all[4 + (row - 1) * 5 + column]!;
    const stops = () => all.filter((button) => button.tabIndex === 0);
    expect(stops()).toEqual([at(1, 1)]);
    at(1, 1).focus();
    const press = (key: string) =>
      fireEvent.keyDown(document.activeElement!, { key });
    press("ArrowRight");
    expect(at(1, 2)).toHaveFocus();
    expect(stops()).toEqual([at(1, 2)]);
    press("ArrowDown");
    expect(at(2, 2)).toHaveFocus();
    press("ArrowDown");
    expect(at(2, 2)).toHaveFocus();
    press("Home");
    expect(at(2, 0)).toHaveFocus();
    press("End");
    expect(at(2, 4)).toHaveFocus();
    press("ArrowUp");
    press("ArrowUp");
    expect(at(0, 4)).toHaveFocus();
    press("Home");
    expect(at(0, 1)).toHaveFocus();
    press("ArrowLeft");
    expect(at(0, 1)).toHaveFocus();
  });

  it("keeps a tab stop when a page has fewer people", () => {
    const { show: again } = show();
    spots().at(-1)!.focus();
    again({ answer: { ...answer, page: [answer.page[0]!] } });
    expect(spots().filter((button) => button.tabIndex === 0)).toHaveLength(1);
  });
});
