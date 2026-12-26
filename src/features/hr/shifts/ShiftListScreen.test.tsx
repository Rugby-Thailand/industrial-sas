import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";

import {
  access,
  deferred,
  here,
  MORNING,
  NIGHT,
  openScreen,
  startRoster,
  traverse,
  type RosterServer,
} from "@tests/fixtures/hr-shifts";

import { hrRefs } from "@/lib/convex/hrApi";

import { HrShiftListScreen } from "./ShiftListScreen";

let server: RosterServer;
let stop: () => void;
beforeEach(() => {
  ({ server, stop } = startRoster());
});
afterEach(() => stop());

const PAGE = "/en/hr/settings/shifts";
const open = (url = PAGE) => openScreen(HrShiftListScreen, url);
const row = (code: string) =>
  screen.getByRole("button", { name: new RegExp(`^Edit shift ${code} `) });
const field = (text: string) => new RegExp(`^${text}( \\*)?$`);

it("lists each shift with its code and times, and says which are off", () => {
  server.shifts = [MORNING, { ...NIGHT, status: "INACTIVE" }];
  open();
  const list = screen.getByRole("list", { name: "Shift list" });
  expect(
    within(list)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual([
    "MorningAM · 08:00–17:00 · 60 min break",
    "NightPM · 20:00–05:00 · 60 min break · Ends the next dayInactive",
  ]);
});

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

it("says what to do when there is no shift", () => {
  server.shifts = [];
  open();
  expect(screen.getByText("No shifts yet")).toBeVisible();
  expect(screen.getByRole("button", { name: "Add shift" })).toBeEnabled();
});

it("Add shift -> explicit Cancel -> next Back returns to the caller with locale, query and hash", async () => {
  open(`${PAGE}?keep=1#list`);
  fireEvent.click(screen.getByRole("button", { name: "Add shift" }));
  const editor = await screen.findByRole("dialog", { name: "Add shift" });
  fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(here()).toBe(`${PAGE}?keep=1#list`));
  await traverse("back");
  await waitFor(() => expect(here()).toBe("/en/hr/today"));
});

it("native Back closes a clean shift editor and Forward reopens the same shift", async () => {
  open();
  fireEvent.click(row("AM"));
  await screen.findByRole("dialog", { name: "Edit shift" });
  await traverse("back");
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(here()).toBe(PAGE);
  await traverse("forward");
  const editor = await screen.findByRole("dialog", { name: "Edit shift" });
  expect(within(editor).getByLabelText(field("Shift code"))).toHaveValue("AM");
});

it("a dirty shift draft asks before native Back discards it, and Discard consumes only the dialog", async () => {
  open(`${PAGE}#list`);
  fireEvent.click(screen.getByRole("button", { name: "Add shift" }));
  const editor = await screen.findByRole("dialog", { name: "Add shift" });
  fireEvent.change(within(editor).getByLabelText(field("Shift code")), {
    target: { value: "NIGHT" },
  });
  await traverse("back");
  await screen.findByRole("dialog", { name: "Discard changes?" });
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(here()).toBe(`${PAGE}#list`));
  await traverse("back");
  await waitFor(() => expect(here()).toBe("/en/hr/today"));
  expect(server.callsTo(hrRefs.saveShift)).toEqual([]);
});

it("a pending shift save blocks native Back and Cancel until it settles, then consumes its dialog", async () => {
  const pending = deferred();
  server.accept(hrRefs.saveShift, () => pending.promise);
  open(`${PAGE}#list`);
  fireEvent.click(row("AM"));
  const editor = await screen.findByRole("dialog", { name: "Edit shift" });
  fireEvent.change(within(editor).getByLabelText(field("Shift name")), {
    target: { value: "Early" },
  });
  fireEvent.click(within(editor).getByRole("button", { name: "Save shift" }));
  await waitFor(() =>
    expect(server.callsTo(hrRefs.saveShift)).toEqual([
      expect.objectContaining({
        warehouseId: "w1",
        shiftId: "s-am",
        expectedVersion: 3,
        code: "AM",
        name: "Early",
        breakMinutes: 60,
        status: "ACTIVE",
      }),
    ]),
  );
  expect(within(editor).getByRole("button", { name: "Cancel" })).toBeDisabled();
  await traverse("back");
  expect(screen.getByRole("dialog", { name: "Edit shift" })).toBeVisible();
  await act(async () => pending.resolve({ written: true, documentId: "s-am" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(here()).toBe(`${PAGE}#list`));
  await traverse("back");
  await waitFor(() => expect(here()).toBe("/en/hr/today"));
});
