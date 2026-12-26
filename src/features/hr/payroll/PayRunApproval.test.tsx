import {
  pay,
  refusedWith,
  renderPayOn,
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

const renderPay = renderPayOn("payroll");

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
const MADE = {
  id: "file-1",
  at: Date.UTC(2026, 11, 26, 3, 20),
  by: "Wipa Kanda",
  people: 3,
  whole: true,
  withdrawn: null,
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
  return renderPay(<HrPayrollScreen />);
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

  it("needs the word that the bank did not pay a downloaded file", async () => {
    const reopen = registerTestMutation(
      payrollRefs.reopenRun,
      vi.fn(() => written({ documentId: "run-dec", work: null })),
    );
    show({ ...APPROVED, bankFiles: [MADE] }, APPROVER);
    expect(screen.getByTestId("hr-pay-bank-file")).toHaveTextContent(
      /10:20 · Wipa Kanda · 3 people$/,
    );
    fireEvent.click(screen.getByTestId("hr-pay-reopen"));
    const form = screen.getByTestId("hr-pay-reason");
    fireEvent.change(within(form).getByRole("textbox"), {
      target: { value: "One bonus is missing" },
    });
    fireEvent.submit(form);
    expect(within(form).getByRole("alert")).toHaveTextContent(
      "If the bank paid it, this cannot be opened again",
    );
    expect(reopen).not.toHaveBeenCalled();
    fireEvent.click(
      within(form).getByRole("checkbox", {
        name: "The bank did not pay the downloaded file",
      }),
    );
    fireEvent.submit(form);
    await waitFor(() =>
      expect(reopen).toHaveBeenCalledWith(
        expect.objectContaining({ bankDidNotPay: true }),
      ),
    );
  });

  it("shows the next approver the withdrawn file, before and after approving", () => {
    const withdrawn = {
      ...MADE,
      withdrawn: {
        at: Date.UTC(2026, 11, 26, 4),
        by: "Anong Suk",
        reason: "One bonus is missing",
      },
    };
    show({ ...TO_APPROVE, bankFiles: [withdrawn] }, APPROVER);
    expect(screen.getByTestId("hr-pay-withdrawn")).toHaveTextContent(
      /File withdrawn, the bank did not pay it.*Anong Suk · .*11:00 · One bonus is missing/,
    );
    cleanup();
    show({ ...APPROVED, bankFiles: [withdrawn] }, APPROVER);
    expect(screen.queryByTestId("hr-pay-withdrawn")).not.toBeInTheDocument();
    expect(screen.getByTestId("hr-pay-bank-file")).toHaveTextContent(
      "File withdrawn, the bank did not pay it One bonus is missing · Anong Suk",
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

  it("asks before another bank file, and names the one there is", async () => {
    pay.opened.mockImplementation(() =>
      part({ totals: { rows: 4, net: NET } }),
    );
    show({ ...APPROVED, bankFiles: [MADE] }, OFFICER, { paymentsOn: true });
    askFile("BANK");
    const ask = screen.getByTestId("hr-pay-another-file");
    expect(ask).toHaveTextContent(
      /There is a bank file already \(.*10:20 · Wipa Kanda\)\. A new one pays everybody again who is not recorded as paid/,
    );
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(ask).not.toBeInTheDocument();
    expect(pay.opened).not.toHaveBeenCalled();
    askFile("BANK");
    fireEvent.click(screen.getByRole("button", { name: "Download another" }));
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    expect(pay.opened).toHaveBeenCalledWith("hr/payrollFiles:download", {
      requestId: expect.any(String),
      file: "BANK",
      period: "run-dec",
      afterFileId: "file-1",
    });
    expect(screen.queryByTestId("hr-pay-another-file")).toBeNull();
  });

  it.each([
    ["was withdrawn", { withdrawn: { at: 0, by: null, reason: "Wrong" } }],
    ["broke off halfway", { whole: false }],
  ])("asks nothing when the only bank file %s", async (_, extra) => {
    pay.opened.mockImplementation(() =>
      part({ totals: { rows: 4, net: NET } }),
    );
    show({ ...APPROVED, bankFiles: [{ ...MADE, ...extra }] }, OFFICER, {
      paymentsOn: true,
    });
    askFile("BANK");
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    expect(pay.opened.mock.calls[0]![1]).not.toHaveProperty("afterFileId");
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

describe("accounts changed since the approval", () => {
  const changed = (extra: object = {}) => ({
    ok: true,
    value: {
      ok: true,
      nextCursor: null,
      items: [
        {
          employeeId: "e4",
          name: "Mali Saelim",
          at: Date.UTC(2026, 11, 26, 3, 20),
          by: "Wipa Kanda",
          byMe: false,
          version: 3,
          ...extra,
        },
      ],
    },
  });
  const on = (accounts: object) => ({
    paymentsOn: true,
    "hr/payrollBankFiles:accounts": accounts,
  });

  it("are named before the bank file, for an approver to approve again", async () => {
    const approve = registerTestMutation(
      payrollRefs.approveAccounts,
      vi.fn(() => written({ documentId: "run-dec", work: null })),
    );
    show(APPROVED, APPROVER, on(changed()));
    const section = screen.getByRole("region", {
      name: "Accounts changed since the approval",
    });
    expect(section).toHaveTextContent("Mali SaelimChanged by Wipa Kanda");
    fireEvent.click(
      within(section).getByRole("button", {
        name: "Approve the new account of Mali Saelim",
      }),
    );
    await waitFor(() =>
      expect(approve).toHaveBeenCalledWith({
        requestId: expect.any(String),
        runId: "run-dec",
        expectedVersion: 5,
        accounts: [{ employeeId: "e4", version: 3 }],
      }),
    );
  });

  it.each([
    ["only pays", OFFICER, {}, {}],
    ["changed the account", APPROVER, { byMe: true }, {}],
    ["calculated the run", APPROVER, {}, { calculatedByMe: true }],
  ])("offer no button to whoever %s", (_, permissions, extra, run) => {
    show({ ...APPROVED, ...run }, permissions, on(changed(extra)));
    const section = screen.getByTestId("hr-pay-accounts");
    expect(section).toHaveTextContent("Mali Saelim");
    expect(within(section).queryByRole("button")).not.toBeInTheDocument();
  });

  it("are looked for past pages that name nobody", async () => {
    const pages: Record<string, object> = {
      first: { items: [], nextCursor: "second" },
      second: { ...changed().value, nextCursor: "third" },
      third: {
        items: [
          {
            ...changed().value.items[0],
            employeeId: "e5",
            name: "Wichai Promma",
          },
        ],
        nextCursor: null,
      },
    };
    show(APPROVED, APPROVER, { paymentsOn: true });
    cleanup();
    pay.query.mockImplementation((name, args) =>
      name === "hr/payrollBankFiles:accounts"
        ? {
            ok: true,
            value: {
              ok: true,
              ...pages[(args as { cursor?: string }).cursor ?? "first"],
            },
          }
        : live[name],
    );
    renderPay(<HrPayrollScreen />);
    const section = screen.getByRole("region", {
      name: "Accounts changed since the approval",
    });
    expect(section).toHaveTextContent("Mali Saelim");
    expect(section).not.toHaveTextContent("Wichai Promma");
    fireEvent.click(
      within(section).getByRole("button", { name: "More people" }),
    );
    expect(section).toHaveTextContent("Wichai Promma");
    expect(
      screen.getAllByText("Accounts changed since the approval"),
    ).toHaveLength(1);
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

  it("records the people of the bank file, and names whom it left out for a tap of their own", async () => {
    const failed = row("e5", "Wichai Promma", "SAME", 1_712_500, {
      payment: { status: "FAILED", attempts: 1, reason: "Account closed" },
    });
    pay.opened.mockImplementation((name) =>
      name === "hr/payrollReads:rows"
        ? written({
            items: [
              MORE,
              NEW,
              { ...SAME[0], via: "CASH", files: [] },
              failed,
              row("e6", "Arun Srisai", "SAME", 1_712_500, {
                via: "NO_ACCOUNT",
                files: [],
              }),
            ],
            nextCursor: null,
          })
        : openedRun(name),
    );
    const record = registerTestMutation(
      payrollRefs.recordPayments,
      vi.fn(() => written({ documentId: "run-dec", status: "CONFIRMED" })),
    );
    show({ ...APPROVED, bankFiles: [MADE] }, OFFICER, { paymentsOn: true });
    await signIn();
    fireEvent.click(screen.getByTestId("hr-pay-all-paid"));
    const groups = await screen.findByRole("region", {
      name: "Record as paid",
    });
    expect(
      within(groups)
        .getAllByRole("listitem")
        .map((one) => one.textContent),
    ).toEqual([
      "In the bank file · 2 peoplePaid",
      "Cash · 1 personMali S.Paid",
      "No bank account · 1 personArun S.Paid",
    ]);
    expect(record).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Record as paid: In the bank file · 2 people",
      }),
    );
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-dec",
        results: ["e2", "e3"].map((id) => ({
          rowId: `row-${id}`,
          status: "PAID",
        })),
      }),
    );
  });

  const everybodyIs = (...items: object[]) =>
    pay.opened.mockImplementation((name) =>
      name === "hr/payrollReads:rows"
        ? written({ items, nextCursor: null })
        : openedRun(name),
    );
  const lines = async () =>
    within(await screen.findByRole("region", { name: "Record as paid" }))
      .getAllByRole("listitem")
      .map((one) => one.textContent);
  const SECOND = {
    ...MADE,
    id: "file-2",
    at: Date.UTC(2026, 11, 26, 4, 5),
    people: 3,
  };

  it("keeps two bank files apart, with whoever is only in one of them by name", async () => {
    const both = { files: ["file-1", "file-2"] };
    everybodyIs(
      { ...MORE, ...both },
      { ...NEW, ...both },
      { ...SAME[0], files: ["file-1"] },
      { ...SAME[1], files: ["file-2"] },
      row("e6", "Arun Srisai", "SAME", 1_712_500, { via: "BANK", files: [] }),
    );
    const record = registerTestMutation(
      payrollRefs.recordPayments,
      vi.fn(() => written({ documentId: "run-dec", status: "CONFIRMED" })),
    );
    show({ ...APPROVED, bankFiles: [SECOND, MADE] }, OFFICER, {
      paymentsOn: true,
    });
    await signIn();
    fireEvent.click(screen.getByTestId("hr-pay-all-paid"));
    expect(await lines()).toEqual([
      expect.stringMatching(
        /^In the file of .*11:05 · 3 peopleIn some files only: Wichai P\.Paid$/,
      ),
      expect.stringMatching(
        /^In the file of .*10:20 · 3 peopleIn some files only: Mali S\.Paid$/,
      ),
      "Has an account, not in the file · 1 personArun S.Paid",
    ]);
    expect(
      screen.getByText("Record only the file the bank was given"),
    ).toBeInTheDocument();
    // The first one was sent after all: nobody who is only in the second.
    fireEvent.click(screen.getByTestId("hr-pay-paid-FILE:file-1"));
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        results: ["e2", "e3", "e4"].map((id) => ({
          rowId: `row-${id}`,
          status: "PAID",
        })),
      }),
    );
  });

  it("shows two files with the same people once, and nobody in a broken one", async () => {
    everybodyIs(
      { ...MORE, files: ["file-1", "file-2", "file-3"] },
      { ...NEW, files: ["file-1", "file-2"] },
      { ...SAME[0], files: ["file-3"] },
    );
    show(
      {
        ...APPROVED,
        bankFiles: [{ ...SECOND, id: "file-3", whole: false }, SECOND, MADE],
      },
      OFFICER,
      { paymentsOn: true },
    );
    expect(
      screen.getAllByTestId("hr-pay-bank-file").map((one) => one.textContent),
    ).toEqual([
      expect.stringMatching(/3 people · not finished$/),
      expect.stringMatching(/3 people$/),
      expect.stringMatching(/3 people$/),
    ]);
    await signIn();
    fireEvent.click(screen.getByTestId("hr-pay-all-paid"));
    expect(await lines()).toEqual([
      expect.stringMatching(/^In the file of .*11:05 · 2 peoplePaid$/),
      "Has an account, not in the file · 1 personMali S.Paid",
    ]);
  });

  it("reads everybody again once a new file was made", async () => {
    everybodyIs(MORE, NEW);
    const view = show({ ...APPROVED, bankFiles: [MADE] }, OFFICER, {
      paymentsOn: true,
    });
    await signIn();
    fireEvent.click(screen.getByTestId("hr-pay-all-paid"));
    expect(await lines()).toHaveLength(1);
    everybodyIs({ ...MORE, files: ["file-1", "file-2"] }, NEW);
    live = {
      ...live,
      ...liveMonth(
        monthWith([{ ...APPROVED, bankFiles: [SECOND, MADE] }], {
          paymentsOn: true,
        }),
      ),
    };
    view.rerender(<HrPayrollScreen />);
    expect(
      screen.queryByRole("region", { name: "Record as paid" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("hr-pay-all-paid"));
    expect(await lines()).toHaveLength(2);
  });

  it("does not call anybody left out of a file while there is none", async () => {
    pay.opened.mockImplementation((name) =>
      name === "hr/payrollReads:rows"
        ? written({
            items: PEOPLE.map((one) => ({ ...one, via: "BANK", files: [] })),
            nextCursor: null,
          })
        : openedRun(name),
    );
    show(APPROVED, OFFICER, { paymentsOn: true });
    await signIn();
    fireEvent.click(screen.getByTestId("hr-pay-all-paid"));
    expect(await screen.findByTestId("hr-pay-paid-BANK")).toHaveAccessibleName(
      "Record as paid: By bank transfer · 4 people",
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
