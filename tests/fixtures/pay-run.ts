/** A made-up December pay run of five people, as the server answers it. */
import { ready, written } from "./pay-screen";

export const RUN = {
  _id: "run-dec",
  kind: "REGULAR",
  status: "CALCULATED",
  payMonth: "2026-12",
  part: 1,
  parts: 1,
  from: "2026-11-26",
  to: "2026-12-25",
  payDate: "2026-12-31",
  version: 3,
  totals: { employees: 5, blocked: 1, warned: 1, paid: 0 },
  changes: {
    since: "2026-11",
    changed: 2,
    gone: [{ employeeId: "e9", code: "E9", name: "Suda Meechai" }],
  },
  cautions: [{ code: "PAYMENT_DETAILS_MISSING", people: 1 }],
  leftOut: [],
  notices: [],
  owing: { people: [], more: 0 },
  paidPastEnd: { people: [], more: 0 },
  bankFiles: [],
  chosen: null,
  people: [],
  daysOpen: false,
  work: null,
  calculatedByMe: true,
};
const line = (
  category: string,
  code: string,
  amountSatang: number,
  extra: object = {},
) => ({
  category,
  code,
  label: code,
  direction: ["SSO", "TAX", "UNPAID"].includes(category)
    ? "DEDUCTION"
    : "EARNING",
  amountSatang,
  note: "",
  ...extra,
});
export const row = (
  id: string,
  name: string,
  attention: string,
  net: number,
  extra: object = {},
) => ({
  _id: `row-${id}`,
  employeeId: id,
  employeeCode: id.toUpperCase(),
  employeeName: name,
  attention,
  salaries: [{ payType: "MONTHLY" }],
  payment: { status: "UNPAID", attempts: 0 },
  via: "FILE",
  files: ["file-1"],
  lines: [line("SALARY", "SALARY", 1_800_000), line("SSO", "SSO", 87_500)],
  issues: [],
  warnings: [],
  net,
  ...extra,
});
export const BLOCKED = row("e1", "Anan Deemak", "BLOCKED", 0, {
  issues: ["SALARY_MISSING"],
  lines: [],
});
export const MORE = row("e2", "Somchai Jaidee", "CHANGED", 1_825_000, {
  lines: [
    line("SALARY", "SALARY", 1_800_000),
    line("OVERTIME", "WORKDAY_OT", 112_500, { minutes: 600 }),
    line("SSO", "SSO", 87_500),
  ],
  change: { netBefore: 1_712_500, cause: { category: "OVERTIME", label: "x" } },
});
export const NEW = row("e3", "Thana Kadee", "CHANGED", 850_000, {
  change: { startedOn: "2026-12-16" },
});
export const SAME = [
  row("e4", "Mali Saelim", "SAME", 1_712_500, {
    warnings: ["PAYMENT_DETAILS_MISSING"],
  }),
  row("e5", "Wichai Promma", "SAME", 1_712_500),
];
export const SETTINGS = {
  frequency: "ONCE",
  cutOffDay: 25,
  pvdEmployeeBasisPoints: 0,
  pvdEmployerBasisPoints: 0,
};
export const PLACES = {
  from: RUN.from,
  to: RUN.to,
  payDate: RUN.payDate,
  days: 30,
  usual: 30,
  parts: 1,
  ratesKnown: true,
  sites: [
    {
      id: "site-a",
      name: "Bang Na",
      periods: [{ id: "p1", from: RUN.from, to: RUN.to, status: "CLOSED" }],
    },
  ],
};

export const monthWith = (runs: readonly object[], extra: object = {}) =>
  ready({ payMonth: "2026-12", paymentsOn: false, runs, own: [], ...extra });

/** What the page's live queries answer for these runs. */
export const liveMonth = (month: unknown): Record<string, unknown> => ({
  "hr/payrollReads:month": month,
  "hr/payrollSettings:get": ready({
    settings: SETTINGS,
    version: 1,
    workRulesFrom: "2026-01-01",
  }),
  "hr/payrollSettings:proposal": ready(PLACES),
  "hr/payrollUnpaid:list": ready({ items: [], nextCursor: null }),
  "hr/payrollBankFiles:accounts": ready({ items: [], nextCursor: null }),
});

/** What the audited commands answer: the total, the changes, everybody. */
export const openedRun = (name: string): unknown => {
  switch (name) {
    case "hr/payrollReads:totals":
      return written({ totals: { ...RUN.totals, net: 6_100_000 } });
    case "hr/payrollReads:changes":
      return written({ items: [BLOCKED, MORE, NEW], nextCursor: null });
    case "hr/payrollReads:rows":
      return written({
        items: [BLOCKED, MORE, NEW, ...SAME],
        nextCursor: null,
      });
    default:
      throw new Error(`Unexpected ${name}`);
  }
};
