import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  asked: [] as string[],
  permissions: [] as string[],
  client: {} as { query?: unknown },
}));
vi.mock("convex/react", () => ({
  useConvex: () => state.client,
  // Nothing else waits: no stand-in, and no other permission to ask with.
  useQuery: (_ref: unknown, args: unknown) =>
    args === "skip" ? undefined : answer({ items: [] }),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    today: "2026-12-26",
    permissions: state.permissions,
  }),
  useHrCan: (code: string) => state.permissions.includes(code),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: React.ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
import { Waiting } from "../today/Waiting";

const MONTH = "hr/payrollReads:month";
const PLACES = "hr/payrollSettings:proposal";
const answer = (value: object) => ({ ok: true, value: { ok: true, ...value } });
const month = (...runs: object[]) =>
  answer({ payMonth: "2026-12", paymentsOn: true, runs, own: [] });
const run = (extra: object = {}) => ({
  part: 1,
  status: "CALCULATED",
  totals: { employees: 64, blocked: 0, warned: 0, paid: 0 },
  work: null,
  sentBack: null,
  daysOpen: false,
  changes: { since: "2026-11", changed: 3, gone: [] },
  ...extra,
});
const places = (to: string, status: string) =>
  answer({
    from: "2026-11-26",
    to,
    sites: [{ periods: [{ from: "2026-11-26", to, status }] }],
  });
/** The row as it stands on Today, in the one list of what waits. */
const show = () => renderWithIntl(<Waiting />, { locale: "en" });
const NOTHING = "Nothing is waiting for you";
const answered = (count: number) =>
  waitFor(() => expect(state.asked).toHaveLength(count));

beforeEach(() => {
  state.permissions = ["hr.payroll.read"];
  state.asked = [];
  state.client = {
    query: async (ref: Parameters<typeof getFunctionName>[0]) => {
      const name = getFunctionName(ref);
      state.asked.push(name);
      const value = state.answers[name];
      if (value === undefined) throw new Error(name);
      return value;
    },
  };
});
afterEach(cleanup);

it("counts whose pay changed and who cannot be paid, without an amount", async () => {
  state.answers = {
    [MONTH]: month(run({ totals: { employees: 64, blocked: 2 } })),
  };
  show();
  const row = await screen.findByRole("link");
  expect(row).toHaveTextContent("Payroll for December");
  expect(row).toHaveTextContent("2 people to fix · 3 changes since Nov");
  expect(row).toHaveAttribute("href", "/hr/payroll?month=2026-12");
  expect(state.asked).toEqual([MONTH]);
});

it("tells the approver that it waits for them", async () => {
  state.answers = { [MONTH]: month(run()) };
  state.permissions.push("hr.payroll.approve");
  show();
  expect(await screen.findByRole("link")).toHaveTextContent(
    "Waiting for you to approve · 3 changes since Nov",
  );
});

it("does not ask an approver to approve what they calculated", async () => {
  state.answers = { [MONTH]: month(run({ calculatedByMe: true })) };
  state.permissions.push("hr.payroll.approve");
  show();
  expect(await screen.findByRole("link")).not.toHaveTextContent("Waiting");
});

it("says that days nobody paid are still open, not that it waits", async () => {
  state.answers = { [MONTH]: month(run({ daysOpen: true })) };
  state.permissions.push("hr.payroll.approve");
  show();
  const row = await screen.findByRole("link");
  expect(row).toHaveTextContent(
    "Some days are not paid yet · 3 changes since Nov",
  );
  expect(row).not.toHaveTextContent("Waiting");
});

it("shows an approver a run for just some people beside the month", async () => {
  const own = run({
    _id: "run-own",
    payMonth: "2026-11",
    chosen: 1,
    people: [{ name: "Anan Deemak" }],
  });
  state.answers = {
    [MONTH]: answer({
      payMonth: "2026-12",
      paymentsOn: true,
      runs: [run({ status: "CONFIRMED" })],
      own: [own, { ...own, _id: "run-draft", status: "DRAFT" }],
    }),
  };
  state.permissions.push("hr.payroll.approve");
  show();
  const row = await screen.findByRole("link");
  expect(row).toHaveTextContent(
    "Separate run, Nov: Anan D.Waiting for you to approve",
  );
  expect(row).toHaveAttribute("href", "/hr/payroll?month=2026-11&run=run-own");
});

it("says that a run came back", async () => {
  state.answers = {
    [MONTH]: month(run({ status: "DRAFT", sentBack: { reason: "Overtime" } })),
  };
  show();
  const row = await screen.findByRole("link");
  expect(row).toHaveTextContent("Sent back to fix");
  // The reason stays on the payroll page.
  expect(row).not.toHaveTextContent("Overtime");
});

it("names the open workplaces once the last day of the month has passed", async () => {
  state.answers = {
    [MONTH]: month(),
    [PLACES]: places("2026-12-25", "DRAFT"),
  };
  show();
  expect(await screen.findByRole("link")).toHaveTextContent(
    "1 workplace not closed",
  );
});

it.each([
  ["the last day is still to come", places("2026-12-31", "DRAFT")],
  ["every workplace is closed", places("2026-12-25", "CLOSED")],
  ["the company has not said how it pays", { ok: true, value: { ok: false } }],
])("shows nothing while %s", async (_, proposal) => {
  state.answers = { [MONTH]: month(), [PLACES]: proposal };
  show();
  await answered(2);
  expect(await screen.findByText(NOTHING)).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
});

it("shows nothing for a run that only waits for its payment", async () => {
  state.answers = { [MONTH]: month(run({ status: "CONFIRMED" })) };
  show();
  await answered(1);
  expect(await screen.findByText(NOTHING)).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
});

it("never says that nothing waits under a run that does, or before it is known", async () => {
  state.answers = { [MONTH]: month(run()) };
  show();
  expect(screen.queryByText(NOTHING)).toBeNull();
  await screen.findByRole("link");
  expect(screen.queryByText(NOTHING)).toBeNull();
});

it("says when the pay run did not load, and asks again", async () => {
  state.answers = {};
  show();
  const again = await screen.findByRole("button", { name: "Try again" });
  expect(screen.queryByText(NOTHING)).toBeNull();
  state.answers = { [MONTH]: month(run()) };
  fireEvent.click(again);
  expect(await screen.findByRole("link")).toHaveTextContent(
    "Payroll for December",
  );
});

it("asks about the second half while the first is being paid", async () => {
  const first = run({ status: "CONFIRMED", parts: 2 });
  const second = run({ part: 2, parts: 2, changes: undefined });
  state.answers = { [MONTH]: month(first, second) };
  show();
  expect(await screen.findByRole("link")).toHaveTextContent("To check");
});

it("goes on to the second half after approval while nobody is paid from here", async () => {
  state.answers = {
    [MONTH]: answer({
      payMonth: "2026-12",
      paymentsOn: false,
      runs: [run({ status: "CONFIRMED", parts: 2 })],
      own: [],
    }),
    [PLACES]: places("2026-12-25", "DRAFT"),
  };
  show();
  expect(await screen.findByRole("link")).toHaveTextContent(
    "1 workplace not closed",
  );
});

it("asks nothing of a member who may not read pay", () => {
  state.permissions = ["hr.payslips.manage", "hr.self.access"];
  show();
  expect(screen.queryByRole("link")).toBeNull();
  expect(state.asked).toEqual([]);
});
