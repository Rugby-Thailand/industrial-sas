import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { api } from "../../../convex/_generated/api";
import { OrderReceiving, type ReceivingDetail } from "./OrderReceiving";

vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ userId: "receiving-user", orgId: "receiving-org" }),
}));

vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/purchasing/orders/order-mixed",
  useSearchParams: () => new URLSearchParams(),
}));

function detail(acceptedUnits: number): ReceivingDetail {
  const line = {
    unit: "ea",
    quantityScale: 0,
    unitPriceMinor: 100,
    amountMinor: 1000,
    issuedUnits: 10,
    canceledUnits: 0,
    reductionPending: false,
  };
  return {
    orderId: "order-mixed",
    number: "PO-001",
    supplierName: "Supplier",
    destination: "Warehouse",
    currency: "THB",
    issuedRevision: 1,
    version: acceptedUnits + 1,
    receivingStatus: "PARTIAL",
    amendmentPending: false,
    totalMinor: 2000,
    lines: [
      {
        ...line,
        lineKey: "L1",
        description: "Installation",
        acceptedUnits,
        outstandingUnits: 10 - acceptedUnits,
      },
      {
        ...line,
        lineKey: "L2",
        description: "Goods",
        acceptedUnits: 1,
        outstandingUnits: 9,
      },
    ],
    events: [],
    exceptions: [],
  };
}

it.each([7, 10])(
  "preserves the service quantity in a mixed receipt when another receipt brings service acceptance to %i",
  async (acceptedUnits) => {
    const record = vi.fn().mockResolvedValue({
      ok: true,
      value: { ok: false, code: "FIELD_INVALID", field: "lines.0" },
    });
    registerTestMutation(api.procurement.receipts.record, record);
    const view = (accepted: number) => (
      <NavigationGuardProvider>
        <OrderReceiving
          receiving={detail(accepted)}
          can={{ record: true, cancel: false, resolve: false }}
        />
      </NavigationGuardProvider>
    );
    const { rerender } = renderWithIntl(view(4), {
      locale: "en",
      preserveProviders: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Record receipt" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(dialog.getByLabelText("Service for L1 performed in full"));
    fireEvent.change(dialog.getByLabelText("Accepted for L2"), {
      target: { value: "2" },
    });
    fireEvent.change(dialog.getByLabelText(/Delivery note or reference/), {
      target: { value: "DN-mixed" },
    });

    rerender(view(acceptedUnits));
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Record receipt" }));
    });

    expect(record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        lines: [
          { lineKey: "L1", acceptedUnits: 6, service: true },
          { lineKey: "L2", acceptedUnits: 2 },
        ],
      }),
    );
    expect(dialog.getByLabelText("Accepted for L1")).toHaveValue("6");
  },
);
