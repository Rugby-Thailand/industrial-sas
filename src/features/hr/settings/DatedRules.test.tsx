import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  items: [] as unknown[],
  save: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQuery: () => ({
    ok: true,
    requestId: "q",
    value: { ok: true, today: "2026-12-26", items: state.items },
  }),
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({ status: "READY", identityKey: "org-a:user-a" }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { guardedNavigate } from "@/lib/navigationGuard";
import { LateRules } from "./LateRules";
import { OvertimeRules } from "./OvertimeRules";
import { ReminderRules } from "./ReminderRules";

const saved = { ok: true, value: { written: true, documentId: "v1" } };
const version = (effectiveFrom: string, rules: object, version = 1) => ({
  id: effectiveFrom,
  effectiveFrom,
  status: "ACTIVE",
  rules,
  version,
});
const show = (page = <LateRules />) =>
  renderWithIntl(<NavigationGuardProvider>{page}</NavigationGuardProvider>, {
    locale: "en",
    preserveProviders: true,
  });
const saveButton = () => screen.getByRole("button", { name: "Save" });
const slider = (name: string) => screen.getByRole("slider", { name });

beforeEach(() => {
  vi.clearAllMocks();
  registerTestMutation(hrRefs.saveWorkRules, state.save);
  registerTestMutation(hrRefs.voidWorkRules, state.remove);
  sessionStorage.clear();
  state.items = [];
  state.save.mockResolvedValue(saved);
  state.remove.mockResolvedValue(saved);
  window.history.replaceState(null, "", "/en/hr/settings?section=late");
});

it("starts a company without rules from five minutes and four hours, next month", async () => {
  show();
  expect(
    screen.getByRole("img", {
      name: "Late after 5 minutes and absent after 4 hours",
    }),
  ).toBeVisible();
  expect(screen.getByLabelText("From")).toHaveValue("2027-01-01");
  fireEvent.click(saveButton());
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  expect(state.save.mock.calls[0]![0]).toMatchObject({
    effectiveFrom: "2027-01-01",
    expectedVersion: 0,
    rules: { attendance: { lateAfterMinutes: 5, absentAfterMinutes: 240 } },
  });
  expect(await screen.findByText("Saved")).toBeVisible();
});

it("moves the bar with the slider, sends the rest unchanged and guards the change", async () => {
  const rules = {
    attendance: {
      lateAfterMinutes: 5,
      absentAfterMinutes: 240,
      mobileOnly: true,
    },
    points: { late: 1, veryLate: 2, absent: 3, earlyLeave: 1 },
  };
  state.items = [version("2027-01-01", rules, 4)];
  show();
  expect(saveButton()).toBeDisabled();
  expect(saveButton()).toHaveAccessibleDescription("Nothing changed yet");

  fireEvent.change(slider("Late after"), { target: { value: "2" } });
  expect(slider("Late after")).toHaveAttribute("aria-valuetext", "10 min");
  expect(
    screen.getByRole("img", {
      name: "Late after 10 minutes and absent after 4 hours",
    }),
  ).toBeVisible();
  const leave = vi.fn();
  act(() => guardedNavigate(leave));
  expect(leave).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));

  fireEvent.click(saveButton());
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  expect(state.save.mock.calls[0]![0]).toMatchObject({
    expectedVersion: 4,
    rules: {
      ...rules,
      attendance: { ...rules.attendance, lateAfterMinutes: 10 },
    },
  });
});

it("asks before it changes past days, and says so to the server only then", async () => {
  show();
  fireEvent.change(screen.getByLabelText("From"), {
    target: { value: "2026-12-01" },
  });
  fireEvent.click(saveButton());
  expect(state.save).not.toHaveBeenCalled();
  expect(screen.getByText(/Closed periods stay as they are/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(saveButton()).toBeEnabled();
  fireEvent.click(saveButton());
  fireEvent.click(screen.getByRole("button", { name: "Change past days" }));
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  expect(state.save.mock.calls[0]![0]).toMatchObject({
    effectiveFrom: "2026-12-01",
    confirmRetroactive: true,
  });
});

it("keeps the change after somebody else saved first, and saves it over the new version", async () => {
  state.items = [
    version("2027-01-01", { attendance: { lateAfterMinutes: 5 } }, 4),
  ];
  state.save.mockResolvedValueOnce({
    ok: true,
    value: { written: false, error: { code: "WORK_RULES_STALE" } },
  });
  const view = show();
  fireEvent.change(slider("Late after"), { target: { value: "3" } });
  state.items = [
    version("2027-01-01", { attendance: { lateAfterMinutes: 10 } }, 5),
  ];
  view.rerender(
    <NavigationGuardProvider>
      <LateRules />
    </NavigationGuardProvider>,
  );
  fireEvent.click(saveButton());
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "These rules changed while you were editing",
  );
  expect(state.save.mock.calls[0]![0]).toMatchObject({ expectedVersion: 4 });
  expect(slider("Late after")).toHaveAttribute("aria-valuetext", "15 min");
  // The refusal is shown first; what follows from it settles right after.
  await act(async () => undefined);
  fireEvent.click(saveButton());
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2));
  expect(state.save.mock.calls[1]![0]).toMatchObject({
    expectedVersion: 5,
    rules: { attendance: { lateAfterMinutes: 15 } },
  });
});

it("shows the change that is coming, where today's rule ends, and takes it back", async () => {
  state.items = [
    version("2027-02-01", { attendance: { lateAfterMinutes: 15 } }, 2),
    version("2026-01-01", { attendance: { lateAfterMinutes: 5 } }),
  ];
  show();
  expect(
    screen.getAllByRole("listitem").map((item) => item.textContent),
  ).toEqual([
    "Late after 5 minNow",
    expect.stringMatching(/^Late after 15 minIn use from 1 Feb/),
  ]);
  fireEvent.change(slider("Late after"), { target: { value: "2" } });
  expect(
    screen.getByText(/^Until 1 Feb .*, then: Late after 15 min$/),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Undo: Late after 15 min" }),
  );
  await waitFor(() => expect(state.remove).toHaveBeenCalledOnce());
  expect(state.remove.mock.calls[0]![0]).toMatchObject({
    versionId: "2027-02-01",
    expectedVersion: 2,
  });
});

it("sends reminders nowhere until lateness gives them a record", () => {
  show(<ReminderRules />);
  fireEvent.change(slider("No clock-in"), { target: { value: "2" } });
  expect(saveButton()).toBeDisabled();
  expect(screen.getByRole("link", { name: "Late and absent" })).toHaveAttribute(
    "href",
    "/hr/settings?section=late",
  );
});

it("stops each overtime rate at the legal minimum and leaves the minimum unsaid", async () => {
  const attendance = { lateAfterMinutes: 5 };
  state.items = [
    version(
      "2026-01-01",
      { attendance, overtime: { automaticCalculation: true } },
      3,
    ),
  ];
  show(<OvertimeRules />);
  const value = (name: string) => slider(name).getAttribute("aria-valuetext");
  expect(value("OT, working day")).toBe("1.5×");
  expect(value("Day off, monthly staff")).toBe("1×");
  expect(value("Day off, daily staff")).toBe("2×");
  expect(value("OT on a day off")).toBe("3×");

  fireEvent.change(slider("Day off, daily staff"), { target: { value: "0" } });
  expect(value("Day off, daily staff")).toBe("2×");
  expect(saveButton()).toBeDisabled();

  fireEvent.change(slider("OT, working day"), { target: { value: "2" } });
  expect(value("OT, working day")).toBe("2×");
  fireEvent.click(saveButton());
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  expect(state.save.mock.calls[0]![0]).toMatchObject({
    effectiveFrom: "2027-01-01",
    rules: {
      attendance,
      overtime: {
        automaticCalculation: true,
        rates: {
          workday: 20_000,
          holidayWork: 10_000,
          holidayWorkUnpaidDay: 20_000,
          holidayOvertime: 30_000,
        },
      },
    },
  });
});

it("takes a coming rate back by removing its record when nothing else changes", async () => {
  const attendance = { lateAfterMinutes: 5 };
  state.items = [
    version("2026-01-01", { attendance }),
    version(
      "2027-02-01",
      {
        attendance,
        overtime: {
          rates: {
            workday: 20_000,
            holidayWork: 10_000,
            holidayWorkUnpaidDay: 20_000,
            holidayOvertime: 30_000,
          },
        },
      },
      2,
    ),
  ];
  show(<OvertimeRules />);
  fireEvent.click(
    screen.getByRole("button", { name: "Undo: 2× · on a day off 3×" }),
  );
  await waitFor(() => expect(state.remove).toHaveBeenCalledOnce());
  expect(state.save).not.toHaveBeenCalled();
});
