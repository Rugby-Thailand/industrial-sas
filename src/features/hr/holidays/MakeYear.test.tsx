import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { hrRefs } from "@/lib/convex/hrApi";
import { guardedNavigate } from "@/lib/navigationGuard";
import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import { CODE } from "../../../../convex/model/authorization/featureRegistry";
import { HrHolidaysScreen } from "../HolidaysScreen";

interface Day {
  readonly date: string;
  readonly name: string;
}
interface List {
  readonly warehouseIds: readonly string[];
  readonly days: readonly Day[];
}
const state = vi.hoisted(() => ({
  saved: {} as Record<string, readonly object[]>,
  kept: {} as Record<string, readonly object[]>,
  lists: [] as readonly unknown[],
  week: undefined as object | undefined,
}));

vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/hr/holidays",
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: ["hr.self.access"],
    today: "2026-12-29",
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    sites: [
      { id: "wh-1", code: "BN", name: "Bang Na" },
      { id: "wh-2", code: "RY", name: "Rayong" },
    ],
    sitesComplete: true,
    identityKey: "org-1:user-1",
    organizationName: "Demo Co",
  }),
}));
// The server's answer: everything is new, except what `kept` says cannot change.
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    if (name === "hr/holidayCalendars:siteHolidays") {
      const { year } = args as { readonly year: number };
      return { ok: true, value: { ok: true, items: state.saved[year] ?? [] } };
    }
    if (name === "hr/holidayYear:workdays") return state.week;
    if (name !== "hr/holidayYear:plan") return undefined;
    state.lists = (args as { readonly lists: readonly List[] }).lists;
    return {
      ok: true,
      value: {
        ok: true,
        sites: (state.lists as readonly List[]).flatMap((list) =>
          list.warehouseIds.map((id) => ({
            warehouseId: id,
            name: id === "wh-1" ? "Bang Na" : "Rayong",
            added: list.days,
            moved: [],
            renamed: [],
            removed: [],
            kept: state.kept[id] ?? [],
            before: [],
            fingerprint: `shown ${id}`,
          })),
        ),
      },
    };
  },
}));

const cells = CODE.companyHolidays;
const ALL = [cells.read, cells.create, cells.update, cells.delete];
function openYear(year: number, grantedCodes: string[] = ALL) {
  window.history.replaceState(null, "", `/en/hr/holidays?hyear=${year}`);
  renderWithIntl(
    <NavigationGuardProvider>
      <EffectiveGrantsProvider value={{ ready: true, grantedCodes }}>
        <HrHolidaysScreen />
      </EffectiveGrantsProvider>
    </NavigationGuardProvider>,
    { locale: "en" },
  );
  fireEvent.click(screen.getAllByRole("button", { name: `Set ${year}` })[0]!);
}
const sentDays = () => (state.lists as readonly List[])[0]!.days;
const dateOf = (name: string) =>
  sentDays().find((day) => day.name.includes(name))?.date;
const SAVED = {
  ok: true,
  requestId: "R-OK",
  value: {
    written: true,
    documentId: "wh-1",
    replayed: false,
    after: [
      { warehouseId: "wh-1", fingerprint: "saved wh-1" },
      { warehouseId: "wh-2", fingerprint: "saved wh-2" },
    ],
  },
};
const workWeek = (people: readonly number[], complete = true) => ({
  ok: true,
  value: { ok: true, complete, people },
});

beforeEach(() => {
  state.saved = {};
  state.kept = {};
  state.lists = [];
  state.week = workWeek([12, 12, 12, 12, 12, 0, 0]);
  sessionStorage.clear();
});

it("makes a year for every workplace with one save, and takes it back", async () => {
  const save = vi.fn((args: Record<string, unknown>) => {
    void args;
    return Promise.resolve(SAVED);
  });
  registerTestMutation(hrRefs.saveHolidayYear, save);
  openYear(2027);
  // The usual public holidays, weekends on their substitute day.
  expect(sentDays()).toHaveLength(18);
  expect(dateOf("มาฆบูชา")).toBe("2027-02-22");
  expect(screen.getAllByText("18 days")).not.toHaveLength(0);

  fireEvent.click(screen.getByRole("button", { name: "Save for 2" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0]![0]).toMatchObject({
    year: 2027,
    lists: [{ warehouseIds: ["wh-1", "wh-2"] }],
    expected: { added: 36, moved: 0, renamed: 0, removed: 0 },
    // What was on the screen, so a change by somebody else is noticed.
    seen: [
      { warehouseId: "wh-1", fingerprint: "shown wh-1" },
      { warehouseId: "wh-2", fingerprint: "shown wh-2" },
    ],
  });

  expect(await screen.findByText("Saved")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1]![0]).toMatchObject({
    lists: [
      { warehouseIds: ["wh-1"], days: [] },
      { warehouseIds: ["wh-2"], days: [] },
    ],
    expected: { added: 0, moved: 0, renamed: 0, removed: 36 },
    seen: SAVED.value.after,
  });
});

it("saves only for the ticked workplaces, and asks for one", () => {
  openYear(2027);
  fireEvent.click(screen.getByRole("checkbox", { name: /Rayong/ }));
  expect(state.lists).toMatchObject([{ warehouseIds: ["wh-1"] }]);
  expect(screen.getByTestId("holiday-year-save")).toBeEnabled();
  fireEvent.click(screen.getByRole("checkbox", { name: /Bang Na/ }));
  expect(screen.getByText("Tick a workplace")).toBeVisible();
  expect(screen.getByTestId("holiday-year-save")).toBeDisabled();
});

it("keeps a weekend holiday on its own day when asked to", () => {
  openYear(2027);
  fireEvent.click(screen.getByRole("button", { name: "Keep Sun 21 Feb" }));
  expect(dateOf("มาฆบูชา")).toBe("2027-02-21");
  fireEvent.click(screen.getByRole("button", { name: "Move to Mon 22 Feb" }));
  expect(dateOf("มาฆบูชา")).toBe("2027-02-22");
});

it("keeps a Saturday holiday where people work Saturdays, says so and offers the move", () => {
  state.week = workWeek([12, 12, 12, 12, 12, 12, 0]);
  openYear(2027);
  expect(dateOf("แรงงาน")).toBe("2027-05-01");
  // Sundays still move.
  expect(dateOf("มาฆบูชา")).toBe("2027-02-22");
  expect(screen.getAllByText("12 people work Saturdays")).not.toHaveLength(0);
  const labour = within(
    screen.getByRole("checkbox", { name: /Labour Day/ }).closest("li")!,
  );
  fireEvent.click(labour.getByRole("button", { name: "Move to Mon 3 May" }));
  expect(dateOf("แรงงาน")).toBe("2027-05-03");
  expect(labour.getByText("12 people work Saturdays")).toBeVisible();
});

it("moves nothing while it is not known who works, and waits for the answer", () => {
  state.week = workWeek([12, 12, 12, 12, 12, 0, 0], false);
  openYear(2027);
  expect(dateOf("แรงงาน")).toBe("2027-05-01");
  expect(
    screen.getAllByText("Not known if anyone works Saturdays"),
  ).not.toHaveLength(0);
});

it("cannot be saved before it is known when people work", () => {
  state.week = undefined;
  openYear(2027);
  expect(state.lists).toHaveLength(0);
  expect(screen.getByTestId("holiday-year-save")).toBeDisabled();
});

it("takes a Buddhist year typed for a day as this year", () => {
  openYear(2028);
  fireEvent.change(screen.getByLabelText("When is Makha Bucha Day?"), {
    target: { value: "2571-02-10" },
  });
  expect(
    screen.queryByLabelText("When is Makha Bucha Day?"),
  ).not.toBeInTheDocument();
});

it("offers no Undo when the server did not say what was saved", async () => {
  const { after: _after, ...value } = SAVED.value;
  registerTestMutation(hrRefs.saveHolidayYear, () =>
    Promise.resolve({ ...SAVED, value }),
  );
  openYear(2027);
  fireEvent.click(screen.getByTestId("holiday-year-save"));
  expect(await screen.findByText("Saved")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

it("asks for a moon holiday nobody has announced yet, and stays open while its year is typed", () => {
  openYear(2028);
  expect(
    screen.getByText("Choose a date for Makha Bucha Day, or untick it"),
  ).toBeVisible();
  expect(screen.getByTestId("holiday-year-save")).toBeDisabled();
  const ask = screen.getByLabelText("When is Makha Bucha Day?");
  fireEvent.change(ask, { target: { value: "0002-02-10" } });
  expect(screen.getByLabelText("When is Makha Bucha Day?")).toBeVisible();
  fireEvent.change(ask, { target: { value: "2028-02-10" } });
  expect(
    screen.queryByLabelText("When is Makha Bucha Day?"),
  ).not.toBeInTheDocument();
  for (const name of ["Visakha Bucha Day", "Asanha Bucha Day"])
    fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(name) }));
  expect(dateOf("มาฆบูชา")).toBe("2028-02-10");
  expect(screen.getByTestId("holiday-year-save")).toBeEnabled();
});

it("starts from last year's list and says 12 of 13 without stopping the save", () => {
  state.saved = {
    2026: [
      { id: "a", date: "2026-01-01", name: "ปีใหม่" },
      { id: "b", date: "2026-05-01", name: "วันแรงงาน" },
      { id: "c", date: "2026-08-20", name: "วันก่อตั้งบริษัท" },
    ],
  };
  openYear(2027);
  expect(sentDays().map((day) => [day.date, day.name])).toEqual([
    ["2027-01-01", "ปีใหม่"],
    ["2027-05-03", "ชดเชยวันแรงงาน"],
    ["2027-08-20", "วันก่อตั้งบริษัท"],
  ]);
  expect(screen.getAllByText("3 of 13 days")).not.toHaveLength(0);
  expect(screen.getByTestId("holiday-year-save")).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Public holidays" }));
  expect(sentDays()).toHaveLength(18);
});

it("says which workplace has a closed month before saving", () => {
  state.kept = {
    "wh-2": [{ date: "2027-01-01", name: "วันขึ้นปีใหม่", why: "CLOSED" }],
  };
  openYear(2027);
  const changes = within(screen.getByRole("region", { name: "What changes" }));
  expect(changes.getByText("Rayong")).toBeVisible();
  expect(changes.getByText(/1 Jan.*the month is closed/)).toBeVisible();
  expect(screen.getByText("1 cannot change")).toBeVisible();
});

it("offers no Undo to somebody who may not remove", async () => {
  registerTestMutation(hrRefs.saveHolidayYear, () => Promise.resolve(SAVED));
  openYear(2027, [cells.read, cells.create, cells.update]);
  fireEvent.click(screen.getByTestId("holiday-year-save"));
  expect(await screen.findByText("Saved")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

it("asks before a changed list is left, and keeps it when the server refuses", async () => {
  registerTestMutation(hrRefs.saveHolidayYear, () =>
    Promise.resolve({
      ok: true,
      requestId: "R-YEAR",
      value: { written: false, error: { code: "HOLIDAYS_CHANGED" } },
    }),
  );
  openYear(2027);
  const chakri = () => screen.getByRole("checkbox", { name: /Chakri Day/ });
  fireEvent.click(chakri());
  fireEvent.click(screen.getByTestId("holiday-year-save"));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(chakri()).not.toBeChecked();

  const leave = vi.fn();
  act(() => guardedNavigate(leave));
  expect(leave).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
  expect(chakri()).not.toBeChecked();
});
