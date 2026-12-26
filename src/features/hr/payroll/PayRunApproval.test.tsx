import {
  pay,
  refusedWith,
  renderPay,
  signInWith,
  written,
} from "@tests/fixtures/pay-screen";
import {
  liveMonth,
  monthWith,
  MORE,
  NEW,
  openedRun,
  row,
  RUN,
  SAME,
  SETTINGS,
} from "@tests/fixtures/pay-run";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerTestMutation } from "@tests/fixtures/convex-mutation";

import { payrollRefs } from "@/lib/convex/payrollApi";
import { downloadCsv } from "@/lib/csv";
import type * as Csv from "@/lib/csv";

import { HrPayrollScreen } from "./PayrollScreen";

vi.mock("@/lib/csv", async (original) => ({
  ...(await original<typeof Csv>()),
  downloadCsv: vi.fn(),
}));

const PEOPLE = [MORE, NEW, ...SAME];
/** Calculated by somebody else, and nobody is blocked. */
const TO_APPROVE = {
  ...RUN,
  calculations: 1,
  calculatedBy: "Wipa Kanda",
  calculatedByMe: false,
  confirmedByMe: false,
  sentBack: null,
  totals: { employees: 4, blocked: 0, warned: 1, paid: 0 },
};
const APPROVED = {
  ...TO_APPROVE,
  status: "CONFIRMED",
  version: 5,
  confirmedBy: "Anong Suk",
};
const APPROVER = ["hr.payroll.read", "hr.payroll.approve"];
const OFFICER = [
  "hr.payroll.read",
  "hr.payroll.manage",
  "hr.payroll.pay",
  "hr.private.read",
];
const NET = 6_100_000;

let live: Record<string, unknown>;
const show = (run: object, permissions: string[], extra: object = {}) => {
  pay.access.permissions = permissions;
  live = { ...liveMonth(monthWith([run], extra)), ...extra };
  renderPay(<HrPayrollScreen />);
};
const signIn = async () => {
  fireEvent.click(screen.getByTestId("hr-pay-open"));
  return await screen.findByTestId("hr-pay-amounts");
};

beforeEach(() => {
  signInWith();
  vi.mocked(downloadCsv).mockReset();
  window.history.replaceState({}, "", "/hr/payroll");
  pay.query.mockImplementation((name) => live[name]);
  pay.opened.mockImplementation((name) =>
    name === "hr/payrollReads:rows"
      ? written({ items: PEOPLE, nextCursor: null })
      : openedRun(name),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("approving", () => {
  it("asks once with the total and the people, then follows the work to its end", async () => {
    const sent: unknown[] = [];
    registerTestMutation(payrollRefs.confirmRun, (args) => {
      sent.push(args);
      return written({
        documentId: "run-dec",
        work: { kind: "CONFIRMING", step: 7 },
      });
    });
    registerTestMutation(payrollRefs.advanceRun, (args) => {
      sent.push(args);
      return written({ documentId: "run-dec", work: null });
    });
    show(TO_APPROVE, APPROVER);
    // Nobody approves an amount they have not opened.
    expect(screen.queryByTestId("hr-pay-approve")).not.toBeInTheDocument();
    await signIn();
    fireEvent.click(screen.getByTestId("hr-pay-approve"));
    const ask = screen.getByTestId("hr-pay-ask");
    expect(ask).toHaveTextContent("Approve ฿61,000 for 4 people?");
    expect(sent).toEqual([]);
    fireEvent.click(within(ask).getByRole("button", { name: "Yes, approve" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toMatchObject({ runId: "run-dec", expectedVersion: 3 });
    expect(sent[1]).toMatchObject({ runId: "run-dec", step: 7 });
  });

  it("shows whoever prepares pay that it waits, and no button", async () => {
    show({ ...TO_APPROVE, calculatedByMe: true }, OFFICER);
    expect(screen.getByTestId("hr-pay-waiting")).toHaveTextContent(
      /^Waiting for the approver$/,
    );
    await signIn();
    expect(screen.queryByTestId("hr-pay-approve")).not.toBeInTheDocument();
  });

  it("tells an approver who calculated it themselves why there is no button", async () => {
    show({ ...TO_APPROVE, calculatedByMe: true }, [...APPROVER, ...OFFICER]);
    expect(screen.getByTestId("hr-pay-waiting")).toHaveTextContent(
      "Whoever calculates cannot approve",
    );
    await signIn();
    expect(screen.queryByTestId("hr-pay-approve")).not.toBeInTheDocument();
  });

  it("offers nothing while somebody cannot be paid", async () => {
    show({ ...TO_APPROVE, totals: RUN.totals }, APPROVER);
    await signIn();
    expect(screen.queryByTestId("hr-pay-approve")).not.toBeInTheDocument();
    expect(screen.queryByTestId("hr-pay-waiting")).not.toBeInTheDocument();
  });

  it("says why the server refused", async () => {
    registerTestMutation(payrollRefs.confirmRun, () =>
      refusedWith("PAYROLL_APPROVER_REQUIRED"),
    );
    show(TO_APPROVE, APPROVER);
    await signIn();
    fireEvent.click(screen.getByTestId("hr-pay-approve"));
    fireEvent.click(screen.getByTestId("hr-pay-approve-yes"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Whoever calculated it cannot approve it",
    );
  });
});

describe("sending back", () => {
  const askWhy = async () => {
    show(TO_APPROVE, APPROVER);
    await signIn();
    fireEvent.click(screen.getByTestId("hr-pay-approve"));
    fireEvent.click(screen.getByTestId("hr-pay-send-back"));
    const form = screen.getByTestId("hr-pay-reason");
    const field = within(form).getByRole("textbox", {
      name: /What needs fixing/,
    });
    return { form, field };
  };

  it("needs a reason, and sends it without the spaces around it", async () => {
    const sendBack = registerTestMutation(
      payrollRefs.sendBackRun,
      vi.fn(() => written({ documentId: "run-dec", work: null })),
    );
    const { form, field } = await askWhy();
    expect(field).toHaveFocus();
    expect(form).toHaveTextContent("Write no amounts here");
    fireEvent.change(field, { target: { value: " x " } });
    fireEvent.submit(form);
    expect(form).toHaveTextContent("Write at least 3 characters");
    expect(sendBack).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "  Somchai’s overtime " } });
    fireEvent.submit(form);
    await waitFor(() => expect(sendBack).toHaveBeenCalledTimes(1));
    expect(sendBack).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-dec",
        expectedVersion: 3,
        reason: "Somchai’s overtime",
      }),
    );
  });

  it("keeps what was written when the server refuses", async () => {
    registerTestMutation(payrollRefs.sendBackRun, () =>
      refusedWith("VERSION_CONFLICT"),
    );
    const { form, field } = await askWhy();
    fireEvent.change(field, { target: { value: "Overtime" } });
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(field).toHaveValue("Overtime");
  });

  it.each([
    [false, "Anong Suk sent it back to fix"],
    [true, "You sent it back to Wipa Kanda"],
  ])("shows who sent it back and why (by me: %s)", (byMe, title) => {
    show(
      {
        ...TO_APPROVE,
        status: "DRAFT",
        sentBack: { reason: "Overtime is wrong", by: "Anong Suk", byMe },
      },
      byMe ? APPROVER : OFFICER,
    );
    const notice = screen.getByTestId("hr-pay-sent-back");
    expect(notice).toHaveTextContent(title);
    expect(notice).toHaveTextContent("Overtime is wrong");
  });
});

describe("after approval", () => {
  it("says who approved, and lets an approver open it again with a reason", async () => {
    const reopen = registerTestMutation(
      payrollRefs.reopenRun,
      vi.fn(() => written({ documentId: "run-dec", work: null })),
    );
    show({ ...APPROVED, confirmedByMe: true }, APPROVER);
    expect(screen.getByText("You approved")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("hr-pay-reopen"));
    fireEvent.change(
      screen.getByRole("textbox", { name: /Why open it again/ }),
      { target: { value: "One bonus is missing" } },
    );
    fireEvent.submit(screen.getByTestId("hr-pay-reason"));
    await waitFor(() =>
      expect(reopen).toHaveBeenCalledWith(
        expect.objectContaining({
          expectedVersion: 5,
          reason: "One bonus is missing",
        }),
      ),
    );
  });

  it.each([
    [
      "somebody was paid",
      { totals: { ...APPROVED.totals, paid: 1 } },
      APPROVER,
    ],
    ["the reader only prepares pay", {}, OFFICER],
  ])("keeps it closed when %s", (_, extra, permissions) => {
    show({ ...APPROVED, ...extra }, permissions);
    expect(screen.getByText("Anong Suk approved")).toBeInTheDocument();
    expect(screen.queryByTestId("hr-pay-reopen")).not.toBeInTheDocument();
  });
});

const fileRows = () =>
  within(screen.getByRole("region", { name: "Files" }))
    .getAllByRole("button", { name: /^Download/ })
    .map((one) => one.getAttribute("aria-label"));

describe("files", () => {
  it("offers each person only the files they may have", () => {
    show(APPROVED, APPROVER);
    expect(fileRows()).toEqual(["Download Everybody’s pay"]);
    cleanup();
    show(APPROVED, OFFICER);
    fireEvent.click(screen.getByTestId("hr-pay-year-files"));
    // No bank file: the company does not pay from here.
    expect(fileRows()).toEqual([
      "Download Everybody’s pay",
      "Download Social security",
      "Download Tax, PND 1",
      "Download Tax, PND 1 Kor",
      "Download Tax certificate, 50 Tawi",
    ]);
    cleanup();
    show(APPROVED, OFFICER, {
      paymentsOn: true,
      "hr/payrollSettings:get": {
        ok: true,
        value: {
          ok: true,
          version: 1,
          workRulesFrom: null,
          settings: { ...SETTINGS, pvdEmployeeBasisPoints: 300 },
        },
      },
    });
    expect(fileRows()).toEqual([
      "Download Bank transfer file",
      "Download Everybody’s pay",
      "Download Social security",
      "Download Tax, PND 1",
      "Download Provident fund",
    ]);
  });

  it("is not there before approval", () => {
    show(TO_APPROVE, OFFICER);
    expect(
      screen.queryByRole("region", { name: "Files" }),
    ).not.toBeInTheDocument();
  });

  const part = (extra: object) =>
    written({
      csv: "a\r\n",
      totals: { rows: 2, net: NET / 2 },
      leftOut: [],
      nextCursor: null,
      runTotals: { employees: 4, net: NET },
      ...extra,
    });
  const askFile = (file: string) =>
    fireEvent.click(
      within(
        screen.getByTestId(`hr-pay-file-${file}`).closest("li")!,
      ).getByRole("button"),
    );

  it("joins every part, asks for a sign-in on the way, and names who is left out", async () => {
    const asked: unknown[] = [];
    let recent = false;
    pay.signInAgain.mockImplementation(() => {
      recent = true;
    });
    pay.opened.mockImplementation((name, args) => {
      expect(name).toBe("hr/payrollFiles:download");
      if (!recent) return refusedWith("REVERIFICATION_REQUIRED", "10");
      asked.push(args);
      return asked.length === 1
        ? part({ nextCursor: "E2" })
        : part({
            csv: "b\r\n",
            totals: { rows: 1, net: NET / 4 },
            leftOut: [
              {
                employeeCode: "E5",
                employeeName: "Wichai Promma",
                reason: "CASH",
                net: NET / 4,
              },
            ],
          });
    });
    show(APPROVED, OFFICER, { paymentsOn: true });
    askFile("BANK");
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    expect(downloadCsv).toHaveBeenCalledWith(
      "payroll-bank-2026-12.csv",
      "a\r\nb\r\n",
    );
    expect(pay.signInAgain).toHaveBeenCalledTimes(1);
    expect(asked).toMatchObject([
      { file: "BANK", period: "run-dec" },
      { file: "BANK", period: "run-dec", cursor: "E2" },
    ]);
    const row = screen.getByTestId("hr-pay-file-BANK").closest("li")!;
    expect(row).toHaveTextContent("Saved 3 people");
    expect(row).toHaveTextContent("Paid in cash: 1 personWichai P.");
    // The page names the person, never the amount.
    expect(row.textContent).not.toMatch(/฿|15,250/);
  });

  it("saves nothing when the parts do not add up to the run", async () => {
    pay.opened.mockImplementation(() => part({}));
    show(APPROVED, OFFICER);
    askFile("REGISTER");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The file does not match this pay run, so it was not saved",
    );
    expect(downloadCsv).not.toHaveBeenCalled();
  });

  it("asks for tax by the day of payment and social security by the month worked", async () => {
    pay.opened.mockImplementation(() =>
      part({ totals: { rows: 0 }, runTotals: undefined }),
    );
    show({ ...APPROVED, payDate: "2027-01-05" }, OFFICER);
    fireEvent.click(screen.getByTestId("hr-pay-year-files"));
    for (const file of ["SSO", "PND1", "TAWI50"]) {
      askFile(file);
      expect(await screen.findByRole("status")).toHaveTextContent(
        "Nobody is in this file",
      );
    }
    expect(
      pay.opened.mock.calls.map(
        ([, args]) => (args as { period: string }).period,
      ),
    ).toEqual(["2026-12", "2027-01", "2027"]);
    expect(downloadCsv).not.toHaveBeenCalled();
  });
});

describe("payments", () => {
  it("says that nobody is paid from here while it is off, whatever somebody holds", async () => {
    show(APPROVED, OFFICER);
    expect(screen.getByTestId("hr-pay-payments-off")).toHaveTextContent(
      "Not paid from here yet",
    );
    await signIn();
    expect(screen.queryByTestId("hr-pay-payments")).not.toBeInTheDocument();
  });

  it("offers an approver without the permission nothing to record", async () => {
    show(APPROVED, APPROVER, { paymentsOn: true });
    expect(screen.getByText("0 of 4 people paid")).toBeInTheDocument();
    await signIn();
    expect(screen.queryByTestId("hr-pay-payments")).not.toBeInTheDocument();
  });

  it("records everybody still unpaid, and leaves a failed transfer alone", async () => {
    const failed = row("e5", "Wichai Promma", "SAME", 1_712_500, {
      payment: { status: "FAILED", attempts: 1, reason: "Account closed" },
    });
    pay.opened.mockImplementation((name) =>
      name === "hr/payrollReads:rows"
        ? written({ items: [MORE, NEW, SAME[0], failed], nextCursor: null })
        : openedRun(name),
    );
    const record = registerTestMutation(
      payrollRefs.recordPayments,
      vi.fn(() => written({ documentId: "run-dec", status: "CONFIRMED" })),
    );
    show(APPROVED, OFFICER, { paymentsOn: true });
    await signIn();
    fireEvent.click(screen.getByTestId("hr-pay-all-paid"));
    expect(
      await screen.findByRole("group", { name: "Record 3 people as paid?" }),
    ).toBeInTheDocument();
    expect(record).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("hr-pay-all-paid-yes"));
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-dec",
        results: ["e2", "e3", "e4"].map((id) => ({
          rowId: `row-${id}`,
          status: "PAID",
        })),
      }),
    );
  });

  it("records a transfer that failed with its reason", async () => {
    const record = registerTestMutation(
      payrollRefs.recordPayments,
      vi.fn(() => written({ documentId: "run-dec", status: "CONFIRMED" })),
    );
    show(APPROVED, OFFICER, { paymentsOn: true });
    const amounts = await signIn();
    fireEvent.click(screen.getByTestId("hr-pay-each"));
    const payments = within(screen.getByTestId("hr-pay-payments"));
    fireEvent.click(await payments.findByText("Mali Saelim"));
    fireEvent.click(payments.getByRole("button", { name: "Transfer failed" }));
    const form = payments.getByTestId("hr-pay-reason");
    fireEvent.submit(form);
    expect(record).not.toHaveBeenCalled();
    fireEvent.change(within(form).getByRole("textbox"), {
      target: { value: "Account closed" },
    });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({
          results: [
            { rowId: "row-e4", status: "FAILED", reason: "Account closed" },
          ],
        }),
      ),
    );
    // The amounts stay, read again from the server.
    await waitFor(() => expect(form).not.toBeInTheDocument());
    expect(amounts).toBeInTheDocument();
    expect(amounts).toHaveTextContent("฿61,000");
  });
});
