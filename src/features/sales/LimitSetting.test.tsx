/** The limit after somebody lowered it: what it says, and saving the same. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import { LimitSetting } from "./LimitSetting";
import { salesWrites } from "./salesApi";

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
  usePathname: () => "/sales/quotations",
}));

const LIMIT = "sales/settings:get";
const show = () =>
  renderWithIntl(<LimitSetting />, { locale: "en", preserveProviders: true });
const open = () =>
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
const save = () => screen.getByRole("button", { name: "Save" });

beforeEach(() => {
  mocks.answers = {
    [LIMIT]: { lowPriceBps: 1_200, mineBps: 1_200, version: 1 },
  };
});

it("says only the limit when it counts for everybody", () => {
  show();
  expect(
    screen.getByText("A price under 12% profit needs a yes"),
  ).toBeVisible();
  expect(document.body).not.toHaveTextContent(/own prices/);
  open();
  expect(save()).toBeDisabled();
});

it("tells who lowered it what counts for their own prices", () => {
  mocks.answers[LIMIT] = {
    lowPriceBps: 500,
    mineBps: 1_200,
    lowered: { by: "Dao Dee", mine: true, fromBps: 1_200 },
    version: 2,
  };
  show();
  expect(
    screen.getByText(/^For your own prices 12% counts until another/),
  ).toBeVisible();
  // Their own second save changes nothing of that.
  open();
  expect(save()).toBeDisabled();
});

it("says nothing more to the only Price approver, for whom it counts", () => {
  mocks.answers[LIMIT] = {
    lowPriceBps: 500,
    mineBps: 500,
    lowered: { by: "Dao Dee", mine: true, fromBps: 1_200 },
    version: 2,
  };
  show();
  expect(document.body).not.toHaveTextContent(/own prices/);
});

it("lets another Price approver save the same number", async () => {
  mocks.answers[LIMIT] = {
    lowPriceBps: 500,
    mineBps: 500,
    lowered: { by: "Dao Dee", mine: false, fromBps: 1_200 },
    version: 2,
  };
  const saved = vi.fn(async (_: unknown) => ({
    ok: true,
    value: { written: true },
  }));
  registerTestMutation(salesWrites.saveLimit, saved);
  show();
  expect(
    screen.getByText(/^Dao lowered it. For their own prices 12% counts/),
  ).toBeVisible();
  open();
  fireEvent.click(save());
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(saved.mock.calls[0]![0]).toMatchObject({
    lowPriceBps: 500,
    expectedVersion: 2,
  });
});

it("explains when another sales setting was saved first", async () => {
  registerTestMutation(salesWrites.saveLimit, async () => ({
    ok: true,
    value: { written: false, error: { code: "VERSION_CONFLICT" } },
  }));
  show();
  open();
  fireEvent.change(screen.getByLabelText("Profit, % of the price"), {
    target: { value: "15" },
  });
  fireEvent.click(save());
  expect(
    await screen.findByText(
      "A sales setting was saved just now. Check the number, then save again.",
    ),
  ).toBeVisible();
});

it("keeps the version typing started from, shows the new limit on conflict, and lets them save again", async () => {
  const write = vi.fn(async (_: unknown): Promise<unknown> => ({
    ok: true,
    value: { written: true },
  }));
  write.mockResolvedValueOnce({
    ok: true,
    value: { written: false, error: { code: "VERSION_CONFLICT" } },
  });
  registerTestMutation(salesWrites.saveLimit, write);
  const view = show();
  open();
  fireEvent.change(screen.getByLabelText("Profit, % of the price"), {
    target: { value: "15" },
  });
  // Somebody else saves a new limit before this person taps Save.
  mocks.answers[LIMIT] = { lowPriceBps: 1_000, mineBps: 1_000, version: 2 };
  view.rerender(<LimitSetting />);
  fireEvent.click(save());
  await waitFor(() => expect(write).toHaveBeenCalledOnce());
  expect(write.mock.calls[0]![0]).toMatchObject({
    lowPriceBps: 1_500,
    expectedVersion: 1,
  });
  const dialog = within(screen.getByRole("dialog"));
  expect(
    await dialog.findByText(
      "A sales setting was saved just now. Check the number, then save again.",
    ),
  ).toBeVisible();
  expect(
    dialog.getByText("A price under 10% profit needs a yes"),
  ).toBeVisible();
  fireEvent.click(save());
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(write.mock.calls[1]![0]).toMatchObject({
    lowPriceBps: 1_500,
    expectedVersion: 2,
  });
});

it("refuses a comma decimal as invalid", () => {
  show();
  open();
  fireEvent.change(screen.getByLabelText("Profit, % of the price"), {
    target: { value: "2,5" },
  });
  expect(screen.getByText("Type a share from 0 to 99.99.")).toBeVisible();
  expect(save()).toBeDisabled();
});
