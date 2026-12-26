import {
  pay,
  refusedWith,
  renderPay,
  renderPayOn,
  setTabHidden,
  signInWith,
  written,
} from "@tests/fixtures/pay-screen";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { chooseOption } from "@tests/fixtures/select-control";

import { payrollRefs } from "@/lib/convex/payrollApi";

import { PayTab } from "../person/PayTab";
import { HrSalariesScreen } from "./SalariesScreen";

const renderSalaries = renderPayOn("salaries");

const PEOPLE = [
  {
    employeeId: "e1",
    code: "E1",
    name: "Somying",
    status: "ACTIVE",
    salary: {
      payType: "MONTHLY",
      amountSatang: 2_000_000,
      effectiveDate: "2026-01-01",
      version: 1,
    },
  },
  {
    employeeId: "e2",
    code: "E2",
    name: "Anan",
    status: "ACTIVE",
    salary: null,
  },
  {
    employeeId: "e3",
    code: "E3",
    name: "Gone",
    status: "INACTIVE",
    salary: null,
  },
];
const personPay = (id = "e1", extra: object = {}) => ({
  employee: { id, code: id.toUpperCase(), name: "Somying" },
  salaries: [
    {
      _id: "s1",
      payType: "MONTHLY",
      amountSatang: 2_000_000,
      effectiveDate: "2026-01-01",
      reason: "Hired",
      version: 1,
    },
  ],
  items: [],
  profile: null,
  provident: null,
  paidThrough: null,
  ...extra,
});
/** Answers by command name; anything else is a mistake in the case. */
const answers = (all: Record<string, unknown>) =>
  pay.opened.mockImplementation((name) => {
    if (!(name in all)) throw new Error(`Unexpected ${name}`);
    return all[name];
  });
const AMOUNT = /20,000/;
const signIn = () => fireEvent.click(screen.getByTestId("hr-pay-open"));

beforeEach(() => {
  signInWith("hr.payroll.read", "hr.payroll.manage");
  answers({
    "hr/salary:list": written({ items: PEOPLE, nextCursor: null }),
    "hr/salary:employeePay": written(personPay()),
  });
});
afterEach(() => {
  setTabHidden(false);
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("asks the server for no amount before somebody signs in again", () => {
  renderSalaries(<HrSalariesScreen />);
  expect(screen.getByText("Sign in again to see amounts")).toBeInTheDocument();
  expect(screen.queryByText("Somying")).not.toBeInTheDocument();
  expect(pay.opened).not.toHaveBeenCalled();
  expect(pay.query).not.toHaveBeenCalled();
});

it("asks nothing of a member who may not read payroll", () => {
  signInWith("hr.payslips.manage");
  renderSalaries(<HrSalariesScreen />);
  expect(screen.getByTestId("hr-denied")).toBeInTheDocument();
  cleanup();
  renderPay(<PayTab employeeId="e1" />);
  expect(screen.getByTestId("hr-denied")).toBeInTheDocument();
  expect(screen.queryByTestId("hr-pay-open")).not.toBeInTheDocument();
  expect(pay.opened).not.toHaveBeenCalled();
});

it("opens Clerk for a sign-in that is too old and repeats the same request", async () => {
  pay.opened
    .mockReturnValueOnce(refusedWith("REVERIFICATION_REQUIRED", "5"))
    .mockReturnValueOnce(written({ items: PEOPLE, nextCursor: null }));
  renderSalaries(<HrSalariesScreen />);
  signIn();
  await screen.findByText(AMOUNT);
  expect(pay.signInAgain).toHaveBeenCalledWith({
    clerk_error: {
      type: "forbidden",
      reason: "reverification-error",
      metadata: { reverification: { level: "first_factor", afterMinutes: 5 } },
    },
  });
  const [first, second] = pay.opened.mock.calls;
  expect(second).toEqual(first);
  // Each try leaves its sign-in token behind.
  expect(pay.clearAuth).toHaveBeenCalledTimes(2);
});

it("stays locked, without an error, when the sign-in dialog is closed", async () => {
  pay.cancel = true;
  answers({ "hr/salary:list": refusedWith("REVERIFICATION_REQUIRED") });
  renderSalaries(<HrSalariesScreen />);
  signIn();
  await waitFor(() => expect(pay.signInAgain).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getByTestId("hr-pay-open")).toBeEnabled());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText("Somying")).not.toBeInTheDocument();
});

it("stays locked and says so when a second sign-in is still not recent", async () => {
  answers({ "hr/salary:list": refusedWith("REVERIFICATION_REQUIRED") });
  renderSalaries(<HrSalariesScreen />);
  signIn();
  expect(await screen.findByRole("alert")).not.toBeEmptyDOMElement();
  expect(pay.opened).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("Somying")).not.toBeInTheDocument();
});

it.each<[string, () => void]>([
  ["the tab is put away", () => setTabHidden(true)],
  ["the page is left", () => void fireEvent(window, new Event("pagehide"))],
])("hides amounts when %s", async (_when, leave) => {
  renderSalaries(<HrSalariesScreen />);
  signIn();
  await screen.findByText(AMOUNT);
  act(() => leave());
  expect(screen.queryByText(AMOUNT)).not.toBeInTheDocument();
  expect(screen.getByText("Amounts are hidden")).toBeInTheDocument();
});

it("hides amounts when the account's session changes", async () => {
  const view = renderSalaries(<HrSalariesScreen />);
  signIn();
  await screen.findByText(AMOUNT);
  pay.auth.sessionId = "session-b";
  view.rerender(<HrSalariesScreen />);
  expect(screen.queryByText(AMOUNT)).not.toBeInTheDocument();
});

it("hides amounts when the time the server gave is over", async () => {
  vi.useFakeTimers();
  answers({
    "hr/salary:list": written({
      items: PEOPLE,
      nextCursor: null,
      expiresAt: Date.now() + 2_000,
    }),
  });
  renderSalaries(<HrSalariesScreen />);
  await act(async () => {
    signIn();
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  });
  expect(screen.getByText(AMOUNT)).toBeInTheDocument();
  act(() => void vi.advanceTimersByTime(2_001));
  expect(screen.queryByText(AMOUNT)).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("time to see amounts");
});

it("drops an answer that arrives after the tab was put away", async () => {
  let resolve: (value: unknown) => void = () => {};
  pay.opened.mockImplementation(
    () => new Promise((settle) => void (resolve = settle)),
  );
  renderSalaries(<HrSalariesScreen />);
  signIn();
  await waitFor(() => expect(pay.opened).toHaveBeenCalledOnce());
  act(() => setTabHidden(true));
  await act(async () => resolve(written({ items: PEOPLE, nextCursor: null })));
  expect(screen.queryByText(AMOUNT)).not.toBeInTheDocument();
});

it("lists everybody, says who has no salary, and keeps people who left aside", async () => {
  renderSalaries(<HrSalariesScreen />);
  signIn();
  const list = await screen.findByRole("list", { name: "Salaries" });
  expect(within(list).getAllByTestId("hr-salary-row")).toHaveLength(2);
  expect(within(list).getByText("Not set")).toBeInTheDocument();
  expect(screen.queryByText("Gone")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("1 not set"));
  expect(screen.queryByText("Somying")).not.toBeInTheDocument();
  expect(screen.getByText("Anan")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Everyone"));
  fireEvent.click(screen.getByRole("button", { name: "1 person who left" }));
  expect(screen.getByText("Gone")).toBeInTheDocument();
});

it("reads one person's pay as a look of its own, and drops it for the next person", async () => {
  renderSalaries(<HrSalariesScreen />);
  signIn();
  fireEvent.click(await screen.findByText("Somying"));
  await screen.findByTestId("hr-person-pay");
  expect(pay.opened).toHaveBeenLastCalledWith("hr/salary:employeePay", {
    employeeId: "e1",
    requestId: expect.any(String),
  });
  // The next person's pay never shows under the last person's answer.
  fireEvent.click(screen.getByText("Anan"));
  expect(screen.queryByTestId("hr-person-pay")).not.toBeInTheDocument();
});

it("offers no change to a member who may only read", async () => {
  signInWith("hr.payroll.read");
  answers({ "hr/salary:employeePay": written(personPay()) });
  renderPay(<PayTab employeeId="e1" />);
  signIn();
  const card = await screen.findByTestId("hr-person-pay");
  expect(within(card).queryByRole("button")).not.toBeInTheDocument();
  // Tax and social security nobody answered yet are not assumed.
  expect(within(card).getAllByText("Not set")).toHaveLength(2);
});

it("offers to take back only a salary no payroll has paid", async () => {
  answers({
    "hr/salary:employeePay": written(
      personPay("e1", {
        paidThrough: "2026-06-30",
        salaries: [
          { ...personPay().salaries[0] },
          {
            _id: "s2",
            payType: "MONTHLY",
            amountSatang: 2_100_000,
            effectiveDate: "2027-01-01",
            reason: "Raise",
            version: 1,
          },
        ],
      }),
    ),
  });
  const removed = vi.fn(async () => written({}));
  registerTestMutation(payrollRefs.removeSalary, removed);
  renderPay(<PayTab employeeId="e1" />);
  signIn();
  await screen.findByTestId("hr-person-pay");
  const remove = screen.getAllByRole("button", { name: /Remove the salary/ });
  expect(remove).toHaveLength(1);
  fireEvent.click(remove[0]!);
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() =>
    expect(removed).toHaveBeenCalledWith({
      requestId: expect.any(String),
      id: "s2",
      expectedVersion: 1,
    }),
  );
});

it("fills in nothing about a new salary and sends the amount in satang", async () => {
  const saved = vi.fn(async () => written({}));
  registerTestMutation(payrollRefs.saveSalaries, saved);
  renderPay(<PayTab employeeId="e1" />);
  signIn();
  await screen.findByTestId("hr-person-pay");
  fireEvent.click(screen.getByRole("button", { name: "Change salary" }));
  const form = screen.getByTestId("hr-salary-form");
  fireEvent.click(within(form).getByRole("button", { name: "Save" }));
  expect(within(form).getByText("Choose monthly or daily")).toBeInTheDocument();
  expect(saved).not.toHaveBeenCalled();
  chooseOption("Paid", "Daily");
  fireEvent.change(within(form).getByLabelText(/Baht/), {
    target: { value: "450.50" },
  });
  fireEvent.change(within(form).getByLabelText(/Starts on/), {
    target: { value: "2027-01-01" },
  });
  fireEvent.change(within(form).getByLabelText(/Reason/), {
    target: { value: "New contract" },
  });
  fireEvent.click(within(form).getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(saved).toHaveBeenCalledWith({
      requestId: expect.any(String),
      rows: [
        {
          employeeId: "e1",
          effectiveDate: "2027-01-01",
          payType: "DAILY",
          amountSatang: 45_050,
          reason: "New contract",
          expectedVersion: 0,
        },
      ],
    }),
  );
  // The saved figures are asked for again, as another recorded look.
  await waitFor(() => expect(pay.opened).toHaveBeenCalledTimes(2));
});
