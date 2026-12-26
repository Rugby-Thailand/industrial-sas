import {
  pay,
  ready,
  renderPay,
  signInWith,
  written,
} from "@tests/fixtures/pay-screen";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";
import { PAYROLL_CODES, PERSON_TABS } from "@/lib/navigationHr";

import { HrPersonScreen } from "./PersonScreen";

// The Pay tab where it lives. What it shows and changes is covered in
// ../payroll/Salaries.test.tsx.

const AMOUNT = /20,000/;
const person = (id: string) => ({
  id,
  code: id.toUpperCase(),
  displayName: id === "e1" ? "Somying" : "Anan",
  status: "ACTIVE",
  siteId: "w1",
  siteCode: "HQ",
  linkedActive: false,
  version: 1,
});
const screenOf = (id: string) => <HrPersonScreen employeeId={id} />;
const tab = (name: string) => screen.getByRole("tab", { name });

beforeEach(() => {
  signInWith(HR_CODES.peopleRead, PAYROLL_CODES.read);
  pay.access.identityKey = "org:user";
  pay.query.mockImplementation((name, args) =>
    name === getFunctionName(hrRefs.employee)
      ? {
          ...ready({
            employee: person((args as { employeeId: string }).employeeId),
          }),
          requestId: "q",
        }
      : undefined,
  );
  pay.opened.mockImplementation((_name, args) =>
    written({
      employee: { id: (args as { employeeId: string }).employeeId },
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
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openPay() {
  fireEvent.click(tab("Pay"));
  expect(screen.queryByText(AMOUNT)).toBeNull();
  fireEvent.click(await screen.findByTestId("hr-pay-open"));
  await screen.findByText(AMOUNT);
}

it("asks for no amount before the tab is opened and somebody signs in again", async () => {
  renderPay(screenOf("e1"));
  expect(pay.opened).not.toHaveBeenCalled();
  fireEvent.click(tab("Pay"));
  expect(await screen.findByTestId("hr-pay-open")).toBeEnabled();
  expect(pay.opened).not.toHaveBeenCalled();
});

it("drops the amounts with the tab", async () => {
  renderPay(screenOf("e1"));
  await openPay();
  fireEvent.click(tab("Job"));
  await waitFor(() => expect(screen.queryByText(AMOUNT)).toBeNull());
  fireEvent.click(tab("Pay"));
  expect(await screen.findByTestId("hr-pay-open")).toBeEnabled();
  expect(screen.queryByText(AMOUNT)).toBeNull();
  expect(pay.opened).toHaveBeenCalledOnce();
});

it.each<[string, () => string]>([
  ["the person", () => "e2"],
  [
    "the member",
    () => {
      pay.access.identityKey = "org:next-user";
      return "e1";
    },
  ],
])("drops the amounts with %s", async (_what, change) => {
  const view = renderPay(screenOf("e1"));
  await openPay();
  const next = change();
  view.rerender(screenOf(next));
  expect(screen.queryByText(AMOUNT)).toBeNull();
  expect(tab("Pay")).toHaveAttribute("aria-selected", "true");
  expect(await screen.findByTestId("hr-pay-open")).toBeEnabled();
  expect(pay.opened).toHaveBeenCalledOnce();
});

it("has no Pay tab for a member who may not read payroll", () => {
  pay.access.permissions = [
    HR_CODES.peopleRead,
    HR_CODES.privateRead,
    HR_CODES.warnings,
  ];
  renderPay(screenOf("e1"));
  expect(tab("Warnings")).toBeVisible();
  expect(screen.queryByRole("tab", { name: "Pay" })).toBeNull();
  expect(screen.queryByTestId("hr-pay-open")).toBeNull();
});

it("keeps seven tabs on one row, with the open one scrolled into view", () => {
  pay.access.permissions = [
    HR_CODES.peopleRead,
    HR_CODES.privateRead,
    HR_CODES.warnings,
    HR_CODES.basicRoles,
    PAYROLL_CODES.read,
  ];
  // Each tab is 90 px wide on a phone 320 px wide.
  const size = (name: "offsetLeft" | "offsetWidth" | "clientWidth") =>
    vi.spyOn(HTMLElement.prototype, name as "offsetLeft", "get");
  size("clientWidth").mockReturnValue(288);
  size("offsetWidth").mockReturnValue(90);
  size("offsetLeft").mockImplementation(function (this: HTMLElement) {
    return this.role === "tab"
      ? 90 * [...this.parentElement!.children].indexOf(this)
      : 0;
  });
  renderPay(screenOf("e1"));
  const row = screen.getByRole("tablist");
  expect(screen.getAllByRole("tab")).toHaveLength(PERSON_TABS.length);
  expect(row).toHaveClass("overflow-x-auto");
  expect(row).not.toHaveClass("flex-wrap");
  expect(row.scrollLeft).toBe(0);
  fireEvent.click(tab("Pay"));
  expect(row.scrollLeft).toBe(6 * 90 - 288);
  fireEvent.click(tab("Job"));
  expect(row.scrollLeft).toBe(0);
});
