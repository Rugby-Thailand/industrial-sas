import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

type Args = Record<string, unknown>;
const state = vi.hoisted(() => ({
  days: (_args: Record<string, unknown>): unknown => undefined,
  asked: [] as Record<string, unknown>[],
  replace: vi.fn(),
  access: {} as Record<string, unknown>,
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) => {
      if (args === "skip" || name(reference) !== "hr/review:queuePage")
        return undefined;
      state.asked.push(args as Args);
      return state.days(args as Args);
    },
    useMutation: getTestMutation,
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => state.access,
}));
vi.mock("next/navigation", async (original) => ({
  ...((await original()) as object),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown }) => (
    <a href={href} {...rest}>
      {children as never}
    </a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: state.replace, back: vi.fn() }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";

import { TeamTodayScreen } from "./TeamTodayScreen";

const TODAY = "2026-10-09";
const person = (id: string, certified = false) => ({
  employeeId: id,
  employeeCode: `EMP-${id}`,
  employeeName: `Employee ${id}`,
  siteCode: "HQ",
  items: [
    {
      businessDate: "2026-10-08",
      status: certified ? "READY" : "EXCEPTION",
      ...(certified ? {} : { issue: "MISSING_RECORD" }),
      disposition: certified ? "ABSENT" : null,
      revision: certified ? 1 : 0,
      certified,
    },
  ],
});
const page = (
  rows: readonly ReturnType<typeof person>[],
  next: string | null = null,
) => ({
  ok: true,
  requestId: "q",
  value: {
    ok: true,
    status: "ready",
    page: rows,
    isDone: next === null,
    continueCursor: next ?? "",
    scanned: rows.length,
    today: TODAY,
    tab: "OPEN",
  },
});
const show = (query = "", locale: "en" | "th" = "en") => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    `/${locale}/hr/team?view=days${query}`,
  );
  return renderWithIntl(
    <NavigationGuardProvider>
      <TeamTodayScreen />
    </NavigationGuardProvider>,
    { locale, hrWorkflow: "team", preserveProviders: true },
  );
};
const last = () => state.asked.at(-1);

beforeEach(() => {
  sessionStorage.clear();
  state.asked.length = 0;
  state.replace.mockReset();
  state.days = () => page([]);
  state.access = {
    status: "READY",
    permissions: [HR_CODES.self, HR_CODES.review],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: TODAY,
    identityKey: "org-a:user-a",
    sites: [
      { id: "w1", code: "HQ", name: "Head office" },
      { id: "w2", code: "P2", name: "Plant 2" },
    ],
  };
});

describe("the days gone by of a team", () => {
  it("lists the last two weeks to check, each day a link to that day", () => {
    state.days = () => page([person("A"), person("B")]);
    show();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Past days",
    );
    expect(last()).toMatchObject({
      // Today is on Team today.
      from: "2026-09-25",
      to: "2026-10-08",
      tab: "OPEN",
      pageSize: 20,
    });
    const rows = within(
      screen.getByRole("list", { name: "To check" }),
    ).getAllByRole("link");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute(
      "href",
      "/hr/review?employee=A&date=2026-10-08",
    );
    expect(rows[0]).toHaveTextContent("EMP-\u2060A");
    expect(rows[0]).toHaveTextContent("No attendance");
  });

  it("asks the server for the certified days, and keeps that in the address", async () => {
    state.days = ({ tab }) =>
      page(tab === "CERTIFIED" ? [person("C", true)] : [person("A")]);
    show();
    fireEvent.click(screen.getByRole("radio", { name: "Certified" }));
    expect(last()).toMatchObject({ tab: "CERTIFIED" });
    expect(screen.getByRole("link", { name: /Employee C/ })).toHaveTextContent(
      "Absent",
    );
    expect(screen.queryByRole("link", { name: /Employee A/ })).toBeNull();
    await waitFor(() =>
      expect(window.location.search).toBe("?view=days&tab=certified"),
    );
  });

  it.each(["certified", "CERTIFIED"])(
    "reads what an older link to the review list asked for (%s)",
    (tab) => {
      show(`&tab=${tab}&from=2026-08-01&to=2026-08-14&site=w2&q=Som`);
      expect(last()).toMatchObject({
        from: "2026-08-01",
        to: "2026-08-14",
        tab: "CERTIFIED",
        warehouseId: "w2",
        search: "Som",
      });
    },
  );

  it.each([
    ["days to come", "&from=2026-10-10&to=2026-10-20"],
    ["an end before the start", "&from=2026-10-08&to=2026-10-01"],
    ["more than a month", "&from=2026-08-01&to=2026-10-01"],
    ["no dates at all", "&from=x&to=y"],
  ])("shows the last two weeks for a link with %s", (_what, query) => {
    show(query);
    expect(last()).toMatchObject({ from: "2026-09-25", to: "2026-10-08" });
  });

  it("takes other days only once they are right, and leaves the rest of the choice", async () => {
    show("&from=2026-10-01&to=2026-10-09&site=w2&q=Som#list");
    fireEvent.click(screen.getByRole("button", { name: /^Dates/ }));
    const sheet = await screen.findByRole("dialog", { name: "Dates" });
    fireEvent.change(within(sheet).getByLabelText("To"), {
      target: { value: "2026-09-30" },
    });
    expect(
      within(sheet).getByText(
        "The end date must be on or after the start date.",
      ),
    ).toHaveAttribute("role", "status");
    const apply = within(sheet).getByRole("button", { name: "Apply filters" });
    expect(apply).toBeDisabled();
    fireEvent.click(within(sheet).getByRole("button", { name: "Last 7 days" }));
    expect(within(sheet).getByLabelText("To")).toHaveValue("2026-10-09");
    expect(last()).toMatchObject({ from: "2026-10-01", to: "2026-10-09" });
    fireEvent.click(apply);
    await waitFor(() =>
      expect(last()).toMatchObject({
        from: "2026-10-03",
        to: "2026-10-09",
        warehouseId: "w2",
        search: "Som",
      }),
    );
    expect(window.location.hash).toBe("#list");
  });

  it("does not open a day of the page before while the next one loads", () => {
    let pending = true;
    state.days = ({ cursor }) =>
      cursor === undefined
        ? page([person("A")], "next")
        : pending
          ? undefined
          : page([person("B")]);
    const view = show();
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "Pages of days" }),
      ).getByRole("button", { name: "Next page" }),
    );
    expect(screen.getByTestId("hr-paged-updating")).toHaveAttribute("inert");
    expect(screen.getByTestId("hr-paged-updating")).toContainElement(
      screen.getByRole("link", { name: /Employee A/ }),
    );
    pending = false;
    view.rerender(
      <NavigationGuardProvider>
        <TeamTodayScreen />
      </NavigationGuardProvider>,
    );
    expect(screen.queryByTestId("hr-paged-updating")).toBeNull();
    expect(screen.getByRole("link", { name: /Employee B/ })).toBeVisible();
  });

  it("goes back to Team today for the same site, which leads here again", () => {
    show("&tab=certified&site=w2");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(state.replace).toHaveBeenCalledWith("/hr/team?site=w2");
    window.history.replaceState({}, "", "/en/hr/team");
    renderWithIntl(<TeamTodayScreen />, { locale: "en", hrWorkflow: "team" });
    expect(screen.getByRole("link", { name: "Past days" })).toHaveAttribute(
      "href",
      "/hr/team?view=days",
    );
  });

  it("says in Thai that nothing is left to check", () => {
    show("", "th");
    expect(screen.getByText("ไม่มีวันที่ต้องตรวจ")).toBeVisible();
    expect(getFunctionName(hrRefs.queuePage)).toBe("hr/review:queuePage");
  });
});
