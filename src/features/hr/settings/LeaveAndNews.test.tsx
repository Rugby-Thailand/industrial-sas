import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  asked: [] as string[],
  search: "",
  write: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (ref: Parameters<typeof name>[0], args: unknown) => {
      if (args === "skip") return undefined;
      state.asked.push(name(ref));
      return state.queries.get(name(ref));
    },
    useMutation: getTestMutation,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    identityKey: "org-a:user-a",
    permissions: ["hr.rules.manage"],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: "2026-12-22",
    sites: [],
  }),
  useHrCan: () => true,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({
    push: state.push,
    replace: state.replace,
    back: state.back,
  }),
  usePathname: () => "/hr/settings",
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";

import { HrSettingsScreen } from "../SettingsScreen";

const answer = (ref: Parameters<typeof getFunctionName>[0], value: object) =>
  void state.queries.set(getFunctionName(ref), {
    ok: true,
    requestId: "q",
    value: { ok: true, ...value },
  });
const DAYS = {
  annualDays: 6,
  firstYearAnnualDays: 0,
  sickPaidDays: 30,
  personalDays: 3,
  maternityDays: 120,
  maternityPaidDays: 60,
  spouseDays: 15,
  newbornCareDays: 15,
  newbornCarePayPercent: 50,
  militaryPaidDays: 60,
};
const rules = (fields: object = {}) =>
  answer(hrRefs.leaveRules, {
    today: "2026-12-22",
    days: DAYS,
    start: null,
    from: null,
    version: 0,
    open: true,
    sources: [{ title: "The law", url: "https://example.test/law" }],
    ...fields,
  });
const NOTHING = { count: 0, names: [] };
const open = (section: string, locale: "en" | "th" = "en") => {
  state.search = `section=${section}`;
  window.history.replaceState(
    null,
    "",
    `/${locale}/hr/settings?${state.search}`,
  );
  return renderWithIntl(
    <NavigationGuardProvider>
      <HrSettingsScreen />
    </NavigationGuardProvider>,
    { locale, hrWorkflow: "settings", preserveProviders: true },
  );
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const type = (name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByRole("spinbutton", { name }), {
    target: { value },
  });
const sent = () => state.write.mock.calls.map(([args]) => args as object);

beforeEach(() => {
  vi.clearAllMocks();
  state.queries.clear();
  state.asked = [];
  sessionStorage.clear();
  state.write.mockResolvedValue({
    ok: true,
    value: { written: true, documentId: "p" },
  });
  for (const ref of [
    hrRefs.saveLeaveRules,
    hrRefs.saveLeaveUsed,
    hrRefs.saveNewsSwitch,
  ])
    registerTestMutation(ref, state.write);
  answer(hrRefs.leaveChecks, {
    people: 3,
    complete: true,
    holidays: [],
    week: NOTHING,
    approver: NOTHING,
  });
});

describe("leave", () => {
  it("is switched on by one press, with the law filled in", async () => {
    rules();
    open("leave");
    expect(
      screen.getByRole("spinbutton", { name: "Annual leave" }),
    ).toHaveValue(6);
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-22");
    // Nothing about what comes after, and no words from the old page.
    expect(state.asked).not.toContain(getFunctionName(hrRefs.leaveChecks));
    expect(document.body).not.toHaveTextContent(/policy|opening|version/i);
    fireEvent.click(button("Turn leave on"));
    await waitFor(() => expect(state.write).toHaveBeenCalledOnce());
    expect(sent()).toEqual([
      {
        requestId: expect.any(String),
        expectedVersion: 0,
        from: "2026-12-22",
        days: DAYS,
      },
    ]);
  });

  it("takes more than the law and says why less is refused", async () => {
    rules();
    open("leave");
    expect(button("One less: Annual leave")).toBeDisabled();
    fireEvent.click(button("One more: Annual leave"));
    type("Personal leave", "2");
    expect(button("Turn leave on")).toHaveAccessibleDescription(
      "Personal leave: from 3 to 366",
    );
    expect(button("Turn leave on")).toBeDisabled();
    type("Personal leave", "4");
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2027-01-01" },
    });
    expect(button("Turn leave on")).toHaveAccessibleDescription(
      "Everybody can ask for leave from 1 Jan 2027.",
    );
    fireEvent.click(button("Turn leave on"));
    await waitFor(() => expect(state.write).toHaveBeenCalledOnce());
    expect(sent()[0]).toMatchObject({
      from: "2027-01-01",
      days: { annualDays: 7, personalDays: 4 },
    });
  });

  it("names people and places that still need something once it is on", () => {
    rules({ start: "2026-12-01", from: "2026-12-01", version: 1, open: false });
    answer(hrRefs.leaveChecks, {
      people: 3,
      complete: true,
      holidays: ["Bang Na"],
      week: { count: 5, names: ["Nok", "Lek", "Dao", "Fah"] },
      approver: NOTHING,
    });
    open("leave");
    const after = screen.getByRole("list", { name: "After leave is on" });
    expect(
      within(after)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      [
        "Days already usedBefore 1 Dec 2026 · optional, any time",
        "/hr/settings?section=leave-used",
      ],
      ["Holidays are missingBang Na", "/hr/settings?section=holidays"],
      ["No working days setNok, Lek, Dao and 2 more", "/hr/employees"],
    ]);
    expect(button("Save")).toHaveAccessibleDescription("On from 1 Dec 2026");
    expect(document.body).not.toHaveTextContent("not everybody");
  });

  it("says that only some people were checked in a large company", () => {
    rules({ start: "2027-02-01", from: "2027-02-01", version: 1, open: true });
    answer(hrRefs.leaveChecks, {
      people: 500,
      complete: false,
      holidays: [],
      week: { count: 1, names: ["Nok"] },
      approver: NOTHING,
    });
    open("leave");
    expect(
      screen.getByRole("link", { name: /No working days set/ }),
    ).toBeVisible();
    expect(screen.getByText("Checked 500 people, not everybody")).toBeVisible();
    // A day to come is no day in the past.
    expect(button("Save")).toHaveAccessibleDescription("On from 1 Feb 2027");
  });
});

describe("days used before", () => {
  const cell = (value: number | null = null, most = 6) => ({ value, most });
  const person = (id: string, name: string, fields: object = {}) => ({
    id,
    name,
    version: 0,
    ANNUAL: cell(),
    SICK: cell(null, 30),
    PERSONAL: cell(null, 3),
    brought: 0,
    ...fields,
  });
  const people = (...page: object[]) =>
    answer(hrRefs.leaveUsed, {
      status: "ready",
      from: "2026-12-22",
      page,
      isDone: true,
      continueCursor: "end",
    });

  it("sends only what was typed, and never a 0 nobody meant", async () => {
    people(person("a", "Nok"), person("b", "Lek", { ANNUAL: null }));
    open("leave-used");
    expect(
      screen.getByRole("spinbutton", { name: "Nok, Annual, not counted" }),
    ).toHaveValue(null);
    // No annual leave yet, so nothing to fill in.
    expect(
      screen.queryByRole("spinbutton", { name: /Lek, Annual/ }),
    ).toBeNull();
    type(/^Nok, Annual/, "2.5");
    fireEvent.click(button("Save"));
    await waitFor(() => expect(state.write).toHaveBeenCalledOnce());
    expect(sent()).toEqual([
      {
        requestId: expect.any(String),
        rows: [{ employeeId: "a", expectedVersion: 0, used: { ANNUAL: 2.5 } }],
      },
    ]);
  });

  it("puts 0 everywhere only when asked, and refuses more than there is", async () => {
    people(person("a", "Nok", { SICK: cell(4, 30), version: 2 }));
    open("leave-used");
    type(/^Nok, Personal/, "3.5");
    expect(button("Save")).toHaveAccessibleDescription(
      "Nok, Personal: 0 to 3, in half days",
    );
    type(/^Nok, Personal/, "");
    // A number that was saved is not wiped by emptying its field.
    type(/^Nok, Sick/, "");
    expect(button("Save")).toBeDisabled();
    type(/^Nok, Sick/, "4");
    expect(button("Save")).toHaveAccessibleDescription("Nothing changed yet");
    fireEvent.click(button("Put 0 in the empty fields"));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(state.write).toHaveBeenCalledOnce());
    expect(sent()[0]).toMatchObject({
      rows: [
        {
          employeeId: "a",
          expectedVersion: 2,
          used: { ANNUAL: 0, PERSONAL: 0 },
        },
      ],
    });
  });

  it("shows what HR typed long ago, and confirms it rather than wiping it", async () => {
    people(
      person("a", "Nok", {
        ANNUAL: { value: null, typed: 1, most: 6 },
        PERSONAL: cell(2, 3),
      }),
    );
    open("leave-used");
    const annual = screen.getByRole("spinbutton", {
      name: "Nok, Annual, not counted",
    });
    expect(annual).toHaveValue(null);
    expect(annual).toHaveAttribute("placeholder", "1+");
    fireEvent.click(button("Put 0 in the empty fields"));
    expect(annual).toHaveValue(1);
    fireEvent.click(button("Save"));
    await waitFor(() => expect(state.write).toHaveBeenCalledOnce());
    expect(sent()[0]).toMatchObject({
      rows: [{ employeeId: "a", used: { ANNUAL: 1, SICK: 0 } }],
    });
  });

  it("goes back to leave, and asks first while something is typed", async () => {
    people(person("a", "Nok"));
    open("leave-used");
    type(/^Nok, Annual/, "1");
    const question = () =>
      screen.queryByRole("dialog", { name: "Discard changes?" });
    fireEvent.click(button("Back"));
    await waitFor(() => expect(question()).toBeVisible());
    fireEvent.click(button("Keep editing"));
    await waitFor(() => expect(question()).toBeNull());
    expect(
      screen.getByRole("spinbutton", { name: /^Nok, Annual/ }),
    ).toHaveValue(1);
    fireEvent.click(button("Back"));
    await waitFor(() => expect(question()).toBeVisible());
    fireEvent.click(button("Discard changes"));
    await waitFor(() =>
      expect(state.replace).toHaveBeenCalledWith("/hr/settings?section=leave"),
    );
  });
});

describe("News", () => {
  it("is one switch with who it goes to and whether people confirm", async () => {
    answer(hrRefs.newsSwitch, {
      on: false,
      audience: "ORGANIZATION",
      confirm: false,
      version: 0,
    });
    open("notices");
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "News" }));
    fireEvent.click(screen.getByRole("radio", { name: "A workplace" }));
    fireEvent.click(
      screen.getByRole("switch", { name: "People confirm that they read it" }),
    );
    fireEvent.click(button("Save"));
    await waitFor(() => expect(state.write).toHaveBeenCalledOnce());
    expect(sent()).toEqual([
      {
        requestId: expect.any(String),
        expectedVersion: 0,
        on: true,
        audience: "SITE",
        confirm: true,
      },
    ]);
  });
});
