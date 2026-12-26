/** Money requests, and taking back what was sent, as the person sees them. */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { hrRefs } from "@/lib/convex/hrApi";
import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

type Args = Record<string, unknown>;
const state = vi.hoisted(() => ({
  answers: new Map<string, (args: Record<string, unknown>) => unknown>(),
  search: "",
  upload: vi.fn(),
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  const client = { query: vi.fn() };
  return {
    useQuery: (ref: Parameters<typeof name>[0], args: Args | "skip") =>
      args === "skip" ? undefined : state.answers.get(name(ref))?.(args),
    useMutation: getTestMutation,
    useConvex: () => client,
  };
});
vi.mock("@/lib/uploadSignedFile", () => ({ uploadSignedFile: state.upload }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.search),
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: ComponentProps<"a">) => (
    <a {...props} href={href} />
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    identityKey: "org:actor",
    permissions: ["hr.self.access"],
    sites: [],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: TODAY,
  }),
  useHrCan: () => true,
}));

import { HrRequestsScreen } from "./RequestsPage";

const TODAY = "2026-12-26";
const ok = (value: unknown) => ({ ok: true, value });
const answer = (name: string, value: unknown) =>
  state.answers.set(name, () => ok(value));
const enabled = (key: string, more: object = {}) => ({
  key,
  enabled: true,
  reasonRequired: true,
  attachmentRequired: false,
  version: 0,
  ...more,
});
const travel = {
  _id: "travel",
  name: "ค่าเดินทาง",
  nameEn: "Travel",
  receiptRequired: false,
  taxable: false,
  active: true,
  version: 1,
};
const meals = {
  ...travel,
  _id: "meals",
  name: "ค่าอาหาร",
  nameEn: "Meals",
  receiptRequired: true,
  maxPerLineSatang: 50_000,
};
const advances = {
  enabled: true,
  maxAmountSatang: 1_000_000,
  maxSalaryBasisPoints: 5_000,
  maxDailyWageDays: 15,
  maxInstallments: 6,
  minWorkedDays: 90,
  maxMonthsAhead: 1,
  approvalDocumentRequired: false,
  version: 1,
};
const list = (...items: object[]) =>
  answer("hr/myRequests:list", {
    ok: true,
    today: TODAY,
    timezone: "Asia/Bangkok",
    employeeId: "me",
    items,
    complete: true,
  });
const correct = (item: object) =>
  answer("hr/myRequests:one", {
    ok: true,
    today: TODAY,
    timezone: "Asia/Bangkok",
    employeeId: "me",
    item,
  });

beforeEach(() => {
  state.answers.clear();
  state.search = "";
  state.upload.mockReset().mockResolvedValue(undefined);
  sessionStorage.clear();
  answer("hr/requestSettings:list", [
    enabled("OFFSITE"),
    enabled("EXPENSE"),
    enabled("ADVANCE"),
  ]);
  answer("hr/claims:categories", [travel, meals]);
  answer("hr/claims:getAdvanceSettings", advances);
  answer("hr/leave:self", {
    ok: true,
    employeeId: "me",
    today: TODAY,
    gate: null,
    types: ["ANNUAL"],
    accounts: [],
    requests: [],
  });
  state.answers.set("hr/requestForm:days", () =>
    ok({ ok: true, today: TODAY, timezone: "Asia/Bangkok", items: [] }),
  );
  answer("hr/requestForm:route", {
    ok: true,
    steps: [
      { label: "SUPERVISOR", hr: false, names: ["Somchai Kit"], more: 0 },
    ],
  });
  list();
});
afterEach(() => cleanup());

const show = (search: string) => {
  state.search = search;
  window.history.replaceState({}, "", `/en/hr/requests${search}`);
  return renderWithIntl(<HrRequestsScreen />, {
    hrWorkflow: "requests",
    locale: "en",
  });
};
const field = (name: string) => screen.getByRole("textbox", { name });
const type = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const pick = (name: string | RegExp, at = 0) =>
  fireEvent.click(screen.getAllByRole("radio", { name })[at]!);
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const send = () => screen.getByRole("button", { name: "Send" });
const attach = (at = 0, count = 1) =>
  fireEvent.change(
    document.querySelectorAll<HTMLInputElement>('input[type="file"]')[at]!,
    {
      target: {
        files: Array.from(
          { length: count },
          () => new File(["x"], "bill.png", { type: "image/png" }),
        ),
      },
    },
  );
const uploads = () => {
  let made = 0;
  return registerTestMutation(
    hrRefs.beginUpload,
    vi.fn((_args: unknown) =>
      Promise.resolve(
        ok({
          written: true,
          attachmentId: `file-${(made += 1)}`,
          uploadUrl: "https://upload.test/x",
        }),
      ),
    ),
  );
};
interface Sent {
  readonly requestId?: string;
  readonly details?: unknown;
}
const saved = () =>
  vi.fn((_args: Sent) =>
    Promise.resolve(ok({ written: true, documentId: "new" })),
  );
const refused = (code: string) =>
  vi.fn((_args: Sent) =>
    Promise.resolve(ok({ written: false, error: { code } })),
  );

describe("an expense", () => {
  it("is offered only with a type to claim, an advance only once set up", () => {
    answer("hr/claims:categories", [{ ...travel, active: false }]);
    answer("hr/claims:getAdvanceSettings", { ...advances, enabled: false });
    show("");
    const kinds = screen.getByRole("radiogroup", { name: "What to ask for" });
    expect(
      within(kinds)
        .getAllByRole("radio")
        .map((radio) => radio.closest("label")?.textContent),
    ).toEqual(["Leave", "Time fix", "Off-site"]);
  });

  it("says what is missing one step at a time, then sends once", async () => {
    uploads();
    const submit = saved();
    registerTestMutation(hrRefs.submitRequest, submit);
    show("?kind=expense");
    expect(screen.getByText("Enter the amount")).toBeVisible();
    expect(send()).toBeDisabled();
    type("Amount", "350.50");
    expect(screen.getByText("Choose the type")).toBeVisible();
    pick("Meals");
    expect(screen.getByText("At most ฿500")).toBeVisible();
    expect(screen.getByText("Attach the receipt first")).toBeVisible();
    attach();
    expect(await screen.findByText("Say what it was for")).toBeVisible();
    expect(screen.getByText("bill.png")).toBeVisible();
    type("What was it for?", "Lunch with ABC");
    const button = send();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(
      await screen.findByText("Sent. Waiting for Somchai K."),
    ).toBeVisible();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![0]).toEqual({
      requestId: expect.any(String),
      details: {
        kind: "EXPENSE",
        title: "Lunch with ABC",
        expenseDate: TODAY,
        lines: [
          {
            categoryId: "meals",
            amountSatang: 35_050,
            attachmentIds: ["file-1"],
          },
        ],
        totalSatang: 35_050,
        settlement: "PAYROLL",
        payMonth: "2026-12",
      },
      reason: "Lunch with ABC",
    });
  });

  it("adds items up, and pays separately when asked", async () => {
    const submit = saved();
    registerTestMutation(hrRefs.submitRequest, submit);
    answer("hr/claims:categories", [travel]);
    show("?kind=expense");
    // One type is no choice.
    expect(
      screen.queryByRole("radiogroup", { name: "Type" }),
    ).not.toBeInTheDocument();
    type("Amount", "120");
    press("Add an item");
    type("Amount of item 2", "80.25");
    expect(screen.getByText("฿200.25")).toBeVisible();
    press("Add an item");
    expect(screen.getByText("Enter the amount")).toBeVisible();
    press("Remove item 3");
    type("What was it for?", "Taxi");
    pick("Separately");
    fireEvent.click(send());
    await screen.findByText(/^Sent\. Waiting for/);
    expect(submit.mock.calls[0]![0].details).toMatchObject({
      lines: [{ amountSatang: 12_000 }, { amountSatang: 8_025 }],
      totalSatang: 20_025,
      settlement: "SEPARATE",
    });
    expect(submit.mock.calls[0]![0].details).not.toHaveProperty("payMonth");
  });

  it("refuses more than the type allows before anything is sent", () => {
    show("?kind=expense");
    type("Amount", "500.01");
    pick("Meals");
    expect(screen.getByText("More than this type allows")).toBeVisible();
    expect(send()).toHaveAccessibleDescription("More than this type allows");
    type("Amount", "500");
    expect(screen.getByText("Attach the receipt first")).toBeVisible();
  });

  it("puts each receipt with its own item, and sends one that failed again", async () => {
    uploads();
    show("?kind=expense");
    type("Amount", "10");
    press("Add an item");
    attach(1);
    const second = screen.getByRole("listitem", { name: "Item 2" });
    expect(within(second).getByRole("status")).toHaveAccessibleName("Sending");
    await waitFor(() =>
      expect(within(second).queryByRole("status")).not.toBeInTheDocument(),
    );
    expect(within(second).getByText("bill.png")).toBeVisible();
    state.upload.mockRejectedValueOnce(new Error("gone"));
    attach(0);
    const first = screen.getByRole("listitem", { name: "Item 1" });
    expect(await within(first).findByRole("alert")).toBeVisible();
    expect(within(second).queryByRole("alert")).not.toBeInTheDocument();
    // The request cannot leave without a file somebody chose.
    expect(send()).toBeDisabled();
    fireEvent.click(
      within(first).getByRole("button", { name: "Send bill.png again" }),
    );
    await waitFor(() =>
      expect(within(first).queryByRole("alert")).not.toBeInTheDocument(),
    );
    expect(within(first).getByText("bill.png")).toBeVisible();
  });

  it("counts the receipts of all items together, and says how many are left", async () => {
    const begin = uploads();
    show("?kind=expense");
    type("Amount", "10");
    press("Add an item");
    attach(0, 20);
    const first = screen.getByRole("listitem", { name: "Item 1" });
    await waitFor(() =>
      expect(within(first).getAllByText("bill.png")).toHaveLength(20),
    );
    expect(screen.queryByText(/more file/u)).not.toBeInTheDocument();
    attach(1, 7);
    expect(await screen.findByText("3 more files")).toBeVisible();
    attach(1, 4);
    const second = screen.getByRole("listitem", { name: "Item 2" });
    expect(within(second).getByRole("alert")).toHaveTextContent(
      "At most 30 files in one claim",
    );
    expect(begin).toHaveBeenCalledTimes(27);
    attach(1, 3);
    expect(await screen.findByText("No more files fit")).toBeVisible();
    for (const button of screen.getAllByRole("button", {
      name: "Attach receipt",
    }))
      expect(button).toBeDisabled();
  });

  it("keeps the amount and the reason through another kind and back", () => {
    show("?kind=expense");
    type("Amount", "99");
    type("What was it for?", "Glue");
    pick("Off-site");
    expect(field("Reason")).toHaveValue("Glue");
    type("Reason", "Glue and tape");
    pick("Expense");
    expect(field("Amount")).toHaveValue("99");
    expect(field("What was it for?")).toHaveValue("Glue and tape");
    expect(window.location.search).toBe("?kind=expense");
  });

  it("asks before Back throws away an amount", async () => {
    window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/today");
    const stop = trackAppHistory();
    state.search = "?kind=expense";
    window.history.pushState({}, "", "/en/hr/requests?kind=expense");
    try {
      renderWithIntl(
        <NavigationGuardProvider>
          <HrRequestsScreen />
        </NavigationGuardProvider>,
        { hrWorkflow: "requests", locale: "en" },
      );
      type("Amount", "99");
      await act(async () => {
        window.history.back();
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(await screen.findByRole("dialog")).toHaveTextContent(/unsaved/i);
      expect(
        screen.getByRole("textbox", { name: "Amount", hidden: true }),
      ).toHaveValue("99");
    } finally {
      stop();
    }
  });

  it("sends again under the same number after the connection dropped", async () => {
    const submit = saved().mockRejectedValueOnce(new Error("offline"));
    registerTestMutation(hrRefs.submitRequest, submit);
    show("?kind=expense");
    type("Amount", "99");
    pick("Travel");
    type("What was it for?", "Bus");
    fireEvent.click(send());
    const retry = await screen.findByRole("button", { name: /again|safely/i });
    expect(field("Amount")).toHaveValue("99");
    await waitFor(() => expect(send()).toBeDisabled());
    fireEvent.click(retry);
    expect(await screen.findByText(/^Sent\. Waiting for/)).toBeVisible();
    expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
  });

  it("corrects one that was sent back, with its receipts still there", async () => {
    const again = registerTestMutation(hrRefs.resubmitRequest, saved());
    correct({
      source: "REQUEST",
      id: "back",
      kind: "EXPENSE",
      status: "RETURNED",
      from: "2026-11-20",
      to: "2026-11-20",
      details: {
        kind: "EXPENSE",
        title: "Lunch",
        expenseDate: "2026-11-20",
        lines: [
          {
            categoryId: "meals",
            amountSatang: 45_000,
            attachmentIds: ["held"],
            description: "Two people",
          },
        ],
        totalSatang: 45_000,
        settlement: "PAYROLL",
        payMonth: "2026-11",
      },
      files: [{ id: "held", name: "old-bill.pdf" }],
      reason: "Lunch",
      note: "With whom?",
      submittedAt: 1,
      version: 4,
    });
    show("?edit=back");
    expect(screen.getByText("“With whom?”")).toBeVisible();
    expect(screen.getByText("old-bill.pdf")).toBeVisible();
    expect(field("Amount")).toHaveValue("450");
    type("What was it for?", "Lunch with ABC");
    press("Send again");
    await screen.findByText(/^Sent\. Waiting for/);
    expect(again).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "back",
        expectedVersion: 4,
        reason: "Lunch with ABC",
        details: expect.objectContaining({
          expenseDate: "2026-11-20",
          // November is paid by now, so it comes with this month's pay.
          payMonth: "2026-12",
          lines: [
            {
              categoryId: "meals",
              amountSatang: 45_000,
              attachmentIds: ["held"],
              description: "Two people",
            },
          ],
        }),
      }),
    );
  });
});

describe("an advance", () => {
  it("shows what comes off each month and sends that plan", async () => {
    const submit = saved();
    registerTestMutation(hrRefs.submitRequest, submit);
    show("?kind=advance");
    expect(
      screen.getByText(
        "At most ฿10,000 · At most 50% of the salary · Paid by the day: at most 15 days of pay · After 90 days of work",
      ),
    ).toBeVisible();
    type("Amount", "6,000");
    fireEvent.change(
      screen.getByRole("slider", { name: "Months to pay it back" }),
      { target: { value: "3" } },
    );
    expect(screen.getByText("฿2,000 × 3 months · Jan – Mar")).toBeVisible();
    pick("Dec");
    expect(screen.getByText("฿2,000 × 3 months · Dec – Feb")).toBeVisible();
    expect(screen.getByText("Say why")).toBeVisible();
    type("Reason", "School fees");
    fireEvent.click(send());
    await screen.findByText(/^Sent\. Waiting for/);
    expect(submit).toHaveBeenCalledWith({
      requestId: expect.any(String),
      details: {
        kind: "ADVANCE",
        amountSatang: 600_000,
        installments: 3,
        firstPayMonth: "2026-12",
      },
      reason: "School fees",
    });
  });

  it("says before sending when what is owed leaves too little", async () => {
    state.answers.set("hr/requestForm:allowed", ({ amountSatang }) =>
      ok({
        ok: true,
        reason: Number(amountSatang) > 400_000 ? "ADVANCE_OVER_LIMIT" : null,
      }),
    );
    show("?kind=advance");
    type("Amount", "5,000");
    expect(
      await screen.findByText("This is more than the advance limit."),
    ).toBeVisible();
    expect(send()).toBeDisabled();
    type("Amount", "4,000");
    expect(screen.getByText("Say why")).toBeVisible();
  });

  it("stops at the most that may be owed, and keeps what the server refuses", async () => {
    registerTestMutation(hrRefs.submitRequest, refused("ADVANCE_LIMIT"));
    show("?kind=advance");
    type("Amount", "10,000.01");
    expect(send()).toHaveAccessibleDescription("At most ฿10,000");
    type("Amount", "10,000");
    type("Reason", "Rent");
    fireEvent.click(send());
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(field("Amount")).toHaveValue("10,000");
    expect(field("Reason")).toHaveValue("Rent");
  });

  it("asks for a document where one is needed", async () => {
    uploads();
    answer("hr/claims:getAdvanceSettings", {
      ...advances,
      approvalDocumentRequired: true,
    });
    show("?kind=advance");
    type("Amount", "100");
    type("Reason", "Rent");
    expect(screen.getByText("Attach the document first")).toBeVisible();
    attach();
    await waitFor(() => expect(send()).toBeEnabled());
  });
});

describe("taking a request back", () => {
  const offsite = (more: object = {}) => ({
    source: "REQUEST",
    id: "one",
    kind: "OFFSITE",
    status: "PENDING",
    from: "2026-12-28",
    to: "2026-12-28",
    details: { kind: "OFFSITE", place: "OFFSITE", location: "Bang Na" },
    files: [],
    reason: "Install",
    submittedAt: 1,
    version: 2,
    ...more,
  });
  const row = () => screen.getByRole("listitem");
  const cross = () =>
    within(row()).queryByRole("button", { name: /^Cancel Off-site/ });

  it("asks once, then withdraws the one that waits", async () => {
    const cancel = registerTestMutation(hrRefs.cancelRequest, saved());
    list(offsite());
    show("?view=sent");
    fireEvent.click(cross()!);
    expect(screen.getByText("Cancel this request?")).toBeVisible();
    press("Don’t cancel");
    expect(screen.queryByText("Cancel this request?")).not.toBeInTheDocument();
    expect(cross()).toHaveFocus();
    expect(cancel).not.toHaveBeenCalled();
    fireEvent.click(cross()!);
    const button = screen.getByRole("button", { name: "Cancel request" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() =>
      expect(
        screen.queryByText("Cancel this request?"),
      ).not.toBeInTheDocument(),
    );
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith({
      requestId: expect.any(String),
      id: "one",
      expectedVersion: 2,
    });
  });

  it("asks the approver, with a reason, once it is approved", async () => {
    const cancel = registerTestMutation(hrRefs.cancelRequest, saved());
    list(offsite({ status: "APPROVED" }));
    show("?view=sent");
    fireEvent.click(cross()!);
    const ask = screen.getByRole("button", { name: "Ask to cancel" });
    expect(ask).toBeDisabled();
    type("Reason", "Customer moved it");
    fireEvent.click(ask);
    await waitFor(() =>
      expect(cancel).toHaveBeenCalledWith(
        expect.objectContaining({ reason: "Customer moved it" }),
      ),
    );
  });

  it("offers no way back once the days went by or the money was paid", () => {
    list(
      offsite({
        status: "APPROVED",
        from: "2026-12-01",
        to: "2026-12-02",
      }),
    );
    show("?view=sent");
    expect(cross()).toBeNull();
    cleanup();
    list(
      offsite({
        kind: "ADVANCE",
        status: "APPROVED",
        paidDate: "2026-12-20",
        details: {
          kind: "ADVANCE",
          amountSatang: 500_000,
          installments: 1,
          firstPayMonth: "2026-12",
        },
      }),
    );
    show("?view=sent");
    expect(screen.getByText("฿5,000")).toBeVisible();
    expect(within(row()).queryByRole("button", { name: /^Cancel/ })).toBeNull();
  });

  it("keeps a request whose cancelling still waits", async () => {
    const cancel = registerTestMutation(hrRefs.cancelRequest, saved());
    list(offsite({ status: "CANCELLATION_REQUESTED" }));
    show("?view=sent");
    press(/^Keep Off-site/);
    press("Keep it");
    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
  });

  it("says why it was refused and leaves the request as it is", async () => {
    registerTestMutation(hrRefs.cancelRequest, refused("VERSION_CONFLICT"));
    list(offsite());
    show("?view=sent");
    fireEvent.click(cross()!);
    press("Cancel request");
    expect(await within(row()).findByRole("alert")).toBeVisible();
    expect(cross()).toBeVisible();
  });

  it("uses the command of each kind for leave and a time fix", async () => {
    const leave = registerTestMutation(hrRefs.cancelLeave, saved());
    const fix = registerTestMutation(hrRefs.withdrawCorrection, saved());
    list({
      source: "LEAVE",
      id: "leave-1",
      kind: "LEAVE",
      leaveType: "ANNUAL",
      status: "PENDING",
      from: "2026-12-29",
      to: "2026-12-29",
      days: 1,
      reason: "",
      submittedAt: 1,
      version: 5,
    });
    show("?view=sent");
    press(/^Cancel /);
    press("Cancel request");
    await waitFor(() =>
      expect(leave).toHaveBeenCalledWith({
        requestId: expect.any(String),
        leaveRequestId: "leave-1",
        expectedVersion: 5,
      }),
    );
    cleanup();
    list({
      source: "CORRECTION",
      id: "fix-1",
      kind: "TIME_FIX",
      status: "PENDING",
      from: "2026-12-24",
      to: "2026-12-24",
      reason: "Forgot",
      submittedAt: 1,
      version: 1,
    });
    show("?view=sent");
    press(/^Cancel /);
    press("Cancel request");
    await waitFor(() =>
      expect(fix).toHaveBeenCalledWith({
        requestId: expect.any(String),
        correctionId: "fix-1",
        expectedVersion: 1,
      }),
    );
  });
});
