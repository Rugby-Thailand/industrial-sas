/** Credit limit dialog: version conflict handling and number validation. */
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { CreditLimitDialog } from "./CreditLimit";

const mocks = vi.hoisted(() => ({ answers: {} as Record<string, unknown> }));
vi.mock("@/lib/convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  const { answerRead } = await import("@tests/fixtures/sales-reads");
  return {
    useQuery_experimental: (read: Parameters<typeof answerRead>[2]) =>
      answerRead(mocks.answers, getFunctionName, read),
  };
});
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/master-data/customers/customer-1",
}));

const LIMIT = "sales/creditLimits:get";
const CUSTOMER_ID = "customer-1" as Id<"customers">;
const baseLimit = {
  limitSatang: 20_000_000,
  owedSatang: 4_500_000,
  orders: 2,
  more: false,
  version: 2,
  changes: [{ limitSatang: 20_000_000, by: "Korn Dee", at: 1 }],
};

beforeEach(() => {
  mocks.answers = { [LIMIT]: baseLimit };
});
afterEach(cleanup);

it("keeps the version typing started from, shows the new limit on conflict, and lets them save again", async () => {
  const write = vi.fn(async (_: unknown): Promise<unknown> => ({
    ok: true,
    value: { written: true },
  }));
  write.mockResolvedValueOnce({
    ok: true,
    value: { written: false, error: { code: "VERSION_CONFLICT" } },
  });
  registerTestMutation(api.sales.creditLimits.set, write);
  const onOpenChange = vi.fn();
  const show = () => (
    <CreditLimitDialog
      customerId={CUSTOMER_ID}
      name="Rayong"
      open
      onOpenChange={onOpenChange}
    />
  );
  const view = renderWithIntl(show(), {
    locale: "en",
    preserveProviders: true,
  });
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Limit, baht"), {
    target: { value: "250000" },
  });
  // Somebody else saves a new credit limit before Save is tapped.
  mocks.answers[LIMIT] = {
    ...baseLimit,
    limitSatang: 30_000_000,
    version: 3,
    changes: [
      { limitSatang: 30_000_000, by: "Ann Dee", at: 2 },
      ...baseLimit.changes,
    ],
  };
  view.rerender(show());
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(write).toHaveBeenCalledOnce());
  expect(write.mock.calls[0]![0]).toMatchObject({
    limitSatang: 25_000_000,
    expectedVersion: 2,
  });
  expect(
    await dialog.findByText(/Somebody else changed it just now/),
  ).toBeVisible();
  expect(dialog.getByText("300,000.00 baht")).toBeVisible();
  expect(dialog.getByLabelText("Limit, baht")).toHaveValue("250000");

  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(write.mock.calls[1]![0]).toMatchObject({
    limitSatang: 25_000_000,
    expectedVersion: 3,
  });
});

it("refuses a comma decimal instead of treating it as empty", () => {
  renderWithIntl(
    <CreditLimitDialog
      customerId={CUSTOMER_ID}
      name="Rayong"
      open
      onOpenChange={vi.fn()}
    />,
    { locale: "en", preserveProviders: true },
  );
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Limit, baht"), {
    target: { value: "12,50" },
  });
  expect(dialog.getByText("Type an amount, or leave it empty.")).toBeVisible();
  expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
});
