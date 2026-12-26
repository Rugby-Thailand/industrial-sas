import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

type Ref = Parameters<typeof getFunctionName>[0];
const state = vi.hoisted(() => ({
  money: {} as Record<string, unknown>,
  saveCategory: vi.fn(),
  saveAdvances: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: Ref, args: unknown) =>
    args === "skip" || getFunctionName(ref) !== "hr/settingsOverview:money"
      ? undefined
      : { ok: true, requestId: "q", value: state.money },
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    identityKey: "org-a:user-a",
    permissions: ["hr.rules.manage"],
    timezone: "Asia/Bangkok",
    sites: [],
    sitesComplete: true,
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { MoneySettings } from "./MoneySettings";

const saved = { ok: true, value: { written: true, documentId: "d" } };
const show = () =>
  renderWithIntl(
    <NavigationGuardProvider>
      <MoneySettings />
    </NavigationGuardProvider>,
    { locale: "en", preserveProviders: true },
  );
const save = () => screen.getByRole("button", { name: "Save" });

beforeEach(() => {
  vi.clearAllMocks();
  registerTestMutation(hrRefs.saveExpenseCategory, state.saveCategory);
  registerTestMutation(hrRefs.saveAdvanceSettings, state.saveAdvances);
  sessionStorage.clear();
  state.saveCategory.mockResolvedValue(saved);
  state.saveAdvances.mockResolvedValue(saved);
  state.money = {
    ok: true,
    categories: [
      {
        _id: "meals",
        name: "ค่าอาหาร",
        nameEn: "Meals",
        maxPerLineSatang: 30_000,
        receiptRequired: true,
        taxable: false,
        active: false,
        version: 3,
      },
    ],
    advances: null,
  };
});

it("shows a type with its rules, and changes it from the version shown", async () => {
  show();
  const row = screen.getByRole("listitem");
  expect(row).toHaveTextContent("MealsReceipt needed · At most ฿300 per item");
  expect(row).toHaveTextContent("Off");
  fireEvent.click(within(row).getByRole("button"));
  const dialog = within(await screen.findByRole("dialog"));
  const most = dialog.getByRole("textbox", { name: /^Limit per item/ });
  expect(most).toHaveValue("300");
  fireEvent.change(most, { target: { value: "" } });
  fireEvent.click(dialog.getByRole("switch", { name: "Can be claimed" }));
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.saveCategory).toHaveBeenCalledOnce());
  expect(state.saveCategory.mock.calls[0]![0]).toEqual({
    requestId: expect.any(String),
    categoryId: "meals",
    expectedVersion: 3,
    name: "ค่าอาหาร",
    nameEn: "Meals",
    receiptRequired: true,
    taxable: false,
    active: true,
  });
});

it("asks for a name and a real amount before it saves a new type", async () => {
  state.money = { ok: true, categories: [], advances: null };
  show();
  expect(screen.getByText(/so nobody can claim an expense/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Add a type" }));
  const dialog = within(await screen.findByRole("dialog"));
  const name = dialog.getByRole("textbox", { name: "Name" });
  fireEvent.change(dialog.getByRole("textbox", { name: /^Limit per item/ }), {
    target: { value: "12.345" },
  });
  const press = dialog.getByRole("button", { name: /^(Add|Save)/ });
  fireEvent.click(press);
  expect(name).toHaveFocus();
  expect(state.saveCategory).not.toHaveBeenCalled();
  fireEvent.change(name, { target: { value: " ค่าเดินทาง " } });
  fireEvent.change(dialog.getByRole("textbox", { name: /^Limit per item/ }), {
    target: { value: "1,500.50" },
  });
  fireEvent.click(press);
  await waitFor(() => expect(state.saveCategory).toHaveBeenCalledOnce());
  expect(state.saveCategory.mock.calls[0]![0]).toMatchObject({
    expectedVersion: 0,
    name: "ค่าเดินทาง",
    maxPerLineSatang: 150_050,
    active: true,
  });
});

it("opens advances only with a limit, and one share fits salary and daily wage", async () => {
  show();
  expect(
    screen.queryByRole("slider", { name: /Paid back within/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("switch", { name: "Staff can ask for an advance" }),
  );
  expect(screen.getByText("Set an amount or a part of the pay")).toBeVisible();
  expect(save()).toBeDisabled();
  const share = screen.getByRole("slider", {
    name: "At most this part of a month’s pay",
  });
  fireEvent.change(share, { target: { value: "5" } });
  expect(share).toHaveAttribute("aria-valuetext", "50% of a month");
  fireEvent.click(save());
  await waitFor(() => expect(state.saveAdvances).toHaveBeenCalledOnce());
  expect(state.saveAdvances.mock.calls[0]![0]).toEqual({
    requestId: expect.any(String),
    expectedVersion: 0,
    enabled: true,
    maxSalaryBasisPoints: 5_000,
    maxDailyWageDays: 15,
    maxInstallments: 3,
    minWorkedDays: 90,
    maxMonthsAhead: 1,
    approvalDocumentRequired: false,
  });
});

it("keeps what is not asked here as it was set before", async () => {
  state.money = {
    ok: true,
    categories: [],
    advances: {
      enabled: true,
      maxAmountSatang: 500_000,
      maxInstallments: 6,
      minWorkedDays: 0,
      maxMonthsAhead: 2,
      approvalDocumentRequired: true,
      version: 7,
    },
  };
  show();
  const most = screen.getByRole("textbox", { name: "Owed at most" });
  expect(most).toHaveValue("5000");
  fireEvent.change(most, { target: { value: "x" } });
  expect(screen.getByText("This amount is not valid")).toBeVisible();
  fireEvent.change(most, { target: { value: "8000" } });
  fireEvent.click(save());
  await waitFor(() => expect(state.saveAdvances).toHaveBeenCalledOnce());
  expect(state.saveAdvances.mock.calls[0]![0]).toMatchObject({
    expectedVersion: 7,
    maxAmountSatang: 800_000,
    maxMonthsAhead: 2,
    approvalDocumentRequired: true,
  });
});
