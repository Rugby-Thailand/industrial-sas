import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../../tests/fixtures/intl-render";

import type { ReceivingDetail } from "./OrderReceiving";
import { FinanceRevision } from "./ReceivingQueues";

vi.mock("@/i18n/navigation", () => ({
  Link: () => null,
  useRouter: () => ({}),
}));

const item = {
  currency: "THB",
  issuedRevision: 1,
  totalMinor: 120_00,
  issue: null,
  lines: [
    {
      lineKey: "L1",
      description: "กล่องกระดาษลูกฟูกขนาดใหญ่สำหรับบรรจุสินค้าส่งออก",
      issuedUnits: 12,
      quantityScale: 0,
      unit: "box",
      amountMinor: 120_00,
    },
  ],
} as unknown as ReceivingDetail;

describe("FinanceRevision", () => {
  it("wraps Thai descriptions and aligns amounts as numbers", () => {
    renderWithIntl(<FinanceRevision item={item} />, { locale: "th" });
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(3);
    const [description, , amount] = within(table).getAllByRole("cell");
    expect(description).toHaveClass("whitespace-normal");
    expect(description).not.toHaveClass("whitespace-nowrap");
    expect(amount).toHaveClass("text-right", "tabular-nums");
  });
});
