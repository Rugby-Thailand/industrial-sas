import {
  pay,
  ready,
  refusedWith,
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

import { HrPayslipsScreen } from "../EmployeePayslipsScreen";
import { notificationHref } from "../NotificationsScreen";

const renderPay = renderPayOn("payslips");

const own = (id: string, payMonth: string, over: object = {}) => ({
  id,
  kind: "REGULAR",
  payMonth,
  from: `${payMonth}-01`,
  to: `${payMonth}-28`,
  payDate: `${payMonth}-28`,
  releasedAt: 1,
  paid: true,
  ...over,
});
const file = (id: string, month: string, over: object = {}) => ({
  id,
  from: `${month}-01`,
  to: `${month}-28`,
  paymentDate: `${month}-28`,
  version: 1,
  publishedAt: 1,
  superseded: false,
  ...over,
});
const POLICY = {
  verificationMinutes: 5,
  policyVersionId: "policy-1",
  capabilityAvailable: true,
};
const line = (code: string, amountSatang: number, over: object = {}) => ({
  category: "BASE",
  code,
  label: code,
  direction: "EARNING",
  amountSatang,
  note: "",
  ...over,
});
const DECEMBER = {
  lines: [
    line("SALARY", 1_800_000),
    line("WORKDAY_OT", 112_500, { category: "OVERTIME", minutes: 600 }),
    line("SSO", 87_500, { category: "SSO", direction: "DEDUCTION" }),
  ],
  net: 1_825_000,
};

let answers: Record<string, unknown>;
beforeEach(() => {
  signInWith("hr.self.access");
  answers = {
    "hr/payrollSlips:self": ready({
      items: [own("dec", "2026-12"), own("nov", "2026-11")],
      nextCursor: null,
    }),
    "hr/payslips:list": ready({
      items: [file("oct", "2026-10")],
      isDone: true,
      continueCursor: "",
      ...POLICY,
    }),
  };
  pay.query.mockImplementation((name) => answers[name]);
  pay.opened.mockImplementation((name) =>
    written(
      name === "hr/payrollSlips:open"
        ? DECEMBER
        : {
            gross: 3_000_000,
            deductions: 150_000,
            net: 2_850_000,
            policyVersionId: "policy-1",
          },
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const months = () =>
  screen.queryAllByTestId("hr-payslip").map((row) => row.textContent);
const month = (name: RegExp) => screen.getByRole("button", { name });
const signIn = () =>
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

it("lists what was calculated here and what came as files together, without an amount", () => {
  renderPay(<HrPayslipsScreen />);
  expect(months()).toEqual([
    "DecemberPaid",
    "NovemberPaid",
    "OctoberPay day 28 Oct",
  ]);
  fireEvent.click(month(/^December/));
  expect(screen.getByText("Sign in again to see amounts")).toBeVisible();
  expect(screen.getByText(/^1.{1,3}28 Dec · pay day 28 Dec$/)).toBeVisible();
  expect(pay.opened).not.toHaveBeenCalled();
  // A slip calculated here has no file.
  expect(screen.queryByRole("button", { name: /Download PDF/ })).toBeNull();
});

it("opens a month after signing in, and the next month without asking again", async () => {
  pay.opened.mockReturnValueOnce(refusedWith("REVERIFICATION_REQUIRED", "15"));
  renderPay(<HrPayslipsScreen />);
  fireEvent.click(month(/^December/));
  signIn();
  const bars = await screen.findByRole("list", { name: "Payslip December" });
  expect(bars).toHaveTextContent("Salary18,000");
  expect(bars).toHaveTextContent("Overtime 10 h1,125");
  expect(bars).toHaveTextContent("Social security−875");
  expect(bars).toHaveTextContent("Net pay18,250");
  expect(pay.signInAgain).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      clerk_error: expect.objectContaining({
        metadata: {
          reverification: { level: "first_factor", afterMinutes: 15 },
        },
      }),
    }),
  );
  // The same command goes again after the sign-in.
  expect(pay.opened.mock.calls[0]).toEqual(pay.opened.mock.calls[1]);
  expect(pay.opened).toHaveBeenLastCalledWith("hr/payrollSlips:open", {
    requestId: expect.any(String),
    rowId: "dec",
  });

  answers["hr/payslips:metadata"] = ready({
    item: file("oct", "2026-10"),
    ...POLICY,
  });
  fireEvent.click(month(/^October/));
  // December closes: one month is open at a time.
  expect(screen.queryByRole("list", { name: "Payslip December" })).toBeNull();
  const october = await screen.findByRole("list", { name: "Payslip October" });
  expect(october).toHaveTextContent("Gross pay30,000");
  expect(october).toHaveTextContent("Deductions−1,500");
  expect(october).toHaveTextContent("Net pay28,500");
  expect(pay.signInAgain).toHaveBeenCalledOnce();
});

it("does not ask by itself after amounts did not open", async () => {
  pay.opened.mockReturnValue(refusedWith("NOT_FOUND"));
  renderPay(<HrPayslipsScreen />);
  fireEvent.click(month(/^December/));
  signIn();
  expect(await screen.findByRole("alert")).toHaveTextContent("Not found");
  expect(pay.opened).toHaveBeenCalledOnce();
  fireEvent.click(month(/^November/));
  // The refusal was about December.
  expect(screen.queryByRole("alert")).toBeNull();
  expect(pay.opened).toHaveBeenCalledOnce();
});

it("drops an answer that comes after the month was closed", async () => {
  let answer: (value: unknown) => void = () => {};
  pay.opened.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  renderPay(<HrPayslipsScreen />);
  fireEvent.click(month(/^December/));
  signIn();
  await waitFor(() => expect(pay.opened).toHaveBeenCalledOnce());
  fireEvent.click(month(/^December/));
  await act(async () => answer(written(DECEMBER)));
  fireEvent.click(month(/^November/));
  expect(screen.queryByText(/18,250/)).toBeNull();
});

it("closes the amounts when the tab is put away or another session starts", async () => {
  const view = renderPay(<HrPayslipsScreen />);
  fireEvent.click(month(/^December/));
  signIn();
  await screen.findByText("18,250");
  act(() => setTabHidden(true));
  expect(screen.queryByText("18,250")).toBeNull();
  act(() => setTabHidden(false));
  expect(screen.queryByText("18,250")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show amounts" }));
  await screen.findByText("18,250");
  pay.auth.sessionId = "session-b";
  view.rerender(<HrPayslipsScreen />);
  expect(screen.queryByText("18,250")).toBeNull();
  expect(screen.queryByTestId("hr-payslip-open")).toBeNull();
});

it("tells two payslips of one month apart, and says when one is not paid yet or was corrected", () => {
  answers["hr/payrollSlips:self"] = ready({
    items: [
      own("second", "2026-12", { payDate: "2026-12-30", paid: false }),
      own("first", "2026-12", { payDate: "2026-12-15" }),
      own("nov", "2026-11", { paid: false }),
    ],
    nextCursor: null,
  });
  answers["hr/payslips:list"] = ready({
    items: [
      file("oct-2", "2026-10", { version: 2 }),
      file("oct-1", "2026-10", { superseded: true }),
    ],
    isDone: true,
    continueCursor: "",
    ...POLICY,
  });
  renderPay(<HrPayslipsScreen />);
  expect(months()).toEqual([
    "DecemberPay day 30 Dec",
    "DecemberPay day 15 DecPaid",
    "NovemberPay day 28 Nov",
    "OctoberCorrectedPay day 28 Oct",
  ]);
});

it("shows the payslips calculated here in a company that never set up files", () => {
  answers["hr/payslips:list"] = {
    ok: true,
    value: { ok: false, code: "POLICY_NOT_ACTIVE" },
  };
  renderPay(<HrPayslipsScreen />);
  expect(months()).toEqual(["DecemberPaid", "NovemberPaid"]);
  expect(screen.queryByRole("alert")).toBeNull();
  cleanup();
  answers["hr/payrollSlips:self"] = ready({ items: [], nextCursor: null });
  renderPay(<HrPayslipsScreen />);
  expect(screen.getByText("No payslips yet")).toBeVisible();
});

it("says so when files cannot be opened here, and offers nothing", () => {
  answers["hr/payslips:list"] = ready({
    items: [file("oct", "2026-10")],
    isDone: true,
    continueCursor: "",
    ...POLICY,
    capabilityAvailable: false,
  });
  renderPay(<HrPayslipsScreen />);
  fireEvent.click(month(/^October/));
  const open = screen.getByTestId("hr-payslip-open");
  expect(open).toHaveTextContent("Amounts cannot be opened yet");
  expect(within(open).queryByRole("button")).toBeNull();
});

it("says once that the account belongs to no employee", () => {
  const unlinked = { ok: true, value: { ok: false, code: "HR_NOT_LINKED" } };
  answers = {
    "hr/payrollSlips:self": unlinked,
    "hr/payslips:list": unlinked,
  };
  renderPay(<HrPayslipsScreen />);
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.queryByText("No payslips yet")).toBeNull();
});

it("goes through every payslip calculated here before the files", () => {
  pay.query.mockImplementation((name, args) => {
    const { cursor } = args as { cursor?: string };
    if (name === "hr/payrollSlips:self")
      return ready(
        cursor === undefined
          ? { items: [own("dec", "2026-12")], nextCursor: "own-2" }
          : { items: [own("nov", "2026-11")], nextCursor: null },
      );
    return ready({
      items: [
        cursor === undefined ? file("oct", "2026-10") : file("sep", "2026-09"),
      ],
      isDone: cursor !== undefined,
      continueCursor: "files-2",
      ...POLICY,
    });
  });
  renderPay(<HrPayslipsScreen />);
  const step = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  expect(months()).toEqual(["DecemberPaid"]);
  step("Next page");
  expect(months()).toEqual(["NovemberPaid", "OctoberPay day 28 Oct"]);
  step("Next page");
  expect(months()).toEqual(["SeptemberPay day 28 Sept"]);
  expect(screen.getByText("Page 3")).toBeVisible();
  expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  step("Previous page");
  step("Previous page");
  expect(months()).toEqual(["DecemberPaid"]);
});

it("opens the month a notice links to, whichever kind it is", () => {
  expect(
    ["PAYSLIP_PUBLISHED", "PAYROLL_SLIP_RELEASED"].map((event) =>
      notificationHref({
        _id: "notice",
        title: "",
        createdAt: 1,
        unread: true,
        event,
        resourceId: "dec",
      }),
    ),
  ).toEqual(["/hr/payslips/dec", "/hr/payslips/dec"]);
  renderPay(<HrPayslipsScreen rowId="dec" />);
  expect(month(/^December/)).toHaveAttribute("aria-expanded", "true");
  expect(month(/^November/)).toHaveAttribute("aria-expanded", "false");
  // It is on the page, so nobody is asked about it, and nothing opens by itself.
  expect(pay.query.mock.calls.map(([name]) => name)).not.toContain(
    "hr/payslips:metadata",
  );
  expect(pay.opened).not.toHaveBeenCalled();
  fireEvent.click(month(/^December/));
  expect(screen.queryByTestId("hr-payslip-open")).toBeNull();
});

it("opens the newer version when the notice is about a replaced one", () => {
  answers["hr/payslips:list"] = ready({
    items: [
      file("oct-2", "2026-10", { version: 2 }),
      file("oct-1", "2026-10", { superseded: true }),
    ],
    isDone: true,
    continueCursor: "",
    ...POLICY,
  });
  answers["hr/payslips:metadata"] = ready({
    item: file("oct-1", "2026-10", { superseded: true }),
    replacementId: "oct-2",
    ...POLICY,
  });
  renderPay(<HrPayslipsScreen rowId="oct-1" />);
  expect(months()).toHaveLength(3);
  expect(month(/^October/)).toHaveAttribute("aria-expanded", "true");
});

it("says that a linked payslip is gone, and still lists the others", () => {
  answers["hr/payslips:metadata"] = {
    ok: true,
    value: { ok: false, code: "NOT_FOUND" },
  };
  renderPay(<HrPayslipsScreen rowId="taken-back" />);
  expect(screen.getByRole("alert")).toHaveTextContent("Not found");
  expect(months()).toHaveLength(3);
  expect(screen.queryByTestId("hr-payslip-open")).toBeNull();
});

it("speaks Thai with the word for one paid month", () => {
  renderPay(<HrPayslipsScreen />, "th");
  expect(months()).toEqual([
    "ธันวาคมจ่ายแล้ว",
    "พฤศจิกายนจ่ายแล้ว",
    "ตุลาคมวันจ่าย 28 ต.ค.",
  ]);
});
