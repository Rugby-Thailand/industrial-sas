/** Starting a new quotation, including when "Price it now" fails half-way. */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { QUOTATION_ID } from "@tests/fixtures/quotation";
import { refusedWith, savedAs } from "@tests/fixtures/sales-screen";

import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import {
  STEP_PERMISSION,
  type Step,
} from "../../../convex/model/sales/quotations";
import { NewQuotation } from "./NewQuotation";
import { salesWrites } from "./salesApi";

const mocks = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  replace: vi.fn(),
}));
vi.mock("@/lib/convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  const { answerRead } = await import("@tests/fixtures/sales-reads");
  return {
    useQuery_experimental: (read: Parameters<typeof answerRead>[2]) =>
      answerRead(mocks.answers, getFunctionName, read),
  };
});
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace, back: vi.fn() }),
  usePathname: () => "/sales/quotations/new",
}));

const show = (...steps: Step[]) =>
  renderWithIntl(
    <EffectiveGrantsProvider
      value={{
        ready: true,
        grantedCodes: steps.map((step) => STEP_PERMISSION[step]),
      }}
    >
      <NewQuotation />
    </EffectiveGrantsProvider>,
    { locale: "en", preserveProviders: true },
  );

beforeEach(() => {
  mocks.replace.mockReset();
  mocks.answers = {
    "sales/reads:people": [
      { step: "CONTACT", names: ["Nok Dee"], more: false },
      { step: "COST", names: ["Beam Dee"], more: false },
      { step: "PRICE", names: ["Ann Dee"], more: false },
    ],
    "customers/linking:searchCustomerOptions": {
      items: [{ customerId: "customer-1", name: "Rayong", code: "C-001" }],
      hasMore: false,
    },
  };
});
afterEach(cleanup);

it("does not make a second quotation when the second step of Price it now fails", async () => {
  const create = vi.fn(async (_: unknown) => savedAs("REQUEST", 1));
  const priceWithoutCost = vi.fn(async (_: unknown): Promise<unknown> =>
    savedAs("PRICING", 2),
  );
  priceWithoutCost.mockResolvedValueOnce(refusedWith("UNKNOWN"));
  registerTestMutation(salesWrites.create, create);
  registerTestMutation(salesWrites.priceWithoutCost, priceWithoutCost);

  show("CONTACT", "PRICE");
  fireEvent.click(screen.getByRole("button", { name: /Rayong/ }));
  fireEvent.change(screen.getByLabelText("What they want"), {
    target: { value: "Mailer box" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Price it now" }));

  expect(await screen.findByText("It was not saved. Try again.")).toBeVisible();
  expect(create).toHaveBeenCalledOnce();
  expect(priceWithoutCost).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole("button", { name: "Price it now" }));
  await waitFor(() => expect(priceWithoutCost).toHaveBeenCalledTimes(2));
  expect(create).toHaveBeenCalledOnce();
  expect(priceWithoutCost.mock.calls[1]![0]).toMatchObject({
    quotationId: QUOTATION_ID,
    expectedRevision: 1,
  });
  await waitFor(() =>
    expect(mocks.replace).toHaveBeenCalledWith(
      `/sales/quotations/${QUOTATION_ID}`,
    ),
  );
});

it("keeps what is typed after a second step that failed", async () => {
  const create = vi.fn(async (_: unknown) => savedAs("REQUEST", 1));
  const saveRequest = vi.fn(async (_: unknown) => savedAs("REQUEST", 2));
  const priceWithoutCost = vi.fn(async (_: unknown): Promise<unknown> =>
    savedAs("PRICING", 3),
  );
  priceWithoutCost.mockResolvedValueOnce(refusedWith("UNKNOWN"));
  registerTestMutation(salesWrites.create, create);
  registerTestMutation(salesWrites.saveRequest, saveRequest);
  registerTestMutation(salesWrites.priceWithoutCost, priceWithoutCost);

  show("CONTACT", "PRICE");
  fireEvent.click(screen.getByRole("button", { name: /Rayong/ }));
  const what = screen.getByLabelText("What they want");
  fireEvent.change(what, { target: { value: "Mailer box" } });
  fireEvent.click(screen.getByRole("button", { name: "Price it now" }));
  await screen.findByText("It was not saved. Try again.");

  fireEvent.change(what, { target: { value: "Mailer box, white" } });
  fireEvent.click(screen.getByRole("button", { name: "Price it now" }));
  await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
  expect(create).toHaveBeenCalledOnce();
  expect(saveRequest.mock.calls[0]![0]).toMatchObject({
    quotationId: QUOTATION_ID,
    expectedRevision: 1,
    request: { what: "Mailer box, white" },
  });
  expect(priceWithoutCost.mock.calls[1]![0]).toMatchObject({
    expectedRevision: 2,
  });
});
