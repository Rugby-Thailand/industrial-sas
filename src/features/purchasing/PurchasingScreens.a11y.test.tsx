import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { axe } from "jest-axe";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";

const mocks = vi.hoisted(() => ({ queries: new Map<string, unknown>() }));
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useQuery_experimental: ({
    query,
    args,
  }: {
    query: Parameters<typeof getFunctionName>[0];
    args: unknown;
  }) => {
    const data =
      args === "skip" ? undefined : mocks.queries.get(getFunctionName(query));
    return data === undefined
      ? { status: "pending" }
      : { status: "success", data };
  },
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : mocks.queries.get(getFunctionName(ref)),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceModule>()),
  // Purchasing needs sign-in only: no warehouse is selected or readable.
  useWorkspace: () => ({
    readiness: { kind: "DENIED", requestId: "r" },
    authenticated: true,
    denied: true,
    failed: false,
    permissionsReady: false,
    navigationPermissions: [],
    warehouses: [],
  }),
}));
// Unanswered command IDs are kept per organization and member.
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ userId: "user-a", orgId: "org-a" }),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => window.location.pathname,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    children,
    prefetch: _prefetch,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean }) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: () => window.history.back(),
  }),
}));

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { api } from "../../../convex/_generated/api";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { PurchaseOrderDetail } from "./PurchaseOrderDetail";
import { NewPurchaseRequest } from "./PurchaseRequestForm";

const ACCESS = getFunctionName(api.procurement.requests.access);
const GET_ORDER = getFunctionName(api.procurement.orders.get);
const buyer = { userId: "u-3", name: "Buyer" };
const order = {
  ok: true,
  value: {
    order: {
      orderId: "po-1",
      number: "PO-000001",
      status: "ACTIVE",
      supplierName: "Siam Safety",
      currency: "THB",
      totalMinor: 60000,
      revision: 1,
      revisionStatus: "DRAFT",
      dispatchStatus: "NOT_SENT",
      nextAction: "AUTHORIZE",
      owner: buyer,
      updatedAt: 1,
    },
    destination: "Main warehouse",
    revisions: [
      {
        revision: 1,
        supplier: { name: "Siam Safety", contactEmail: "sales@siam.example" },
        currency: "THB",
        destination: "Main warehouse",
        terms: {},
        lines: [
          {
            lineKey: "L1",
            description: "Nitrile gloves",
            unit: "box",
            quantityScale: 0,
            quantityUnits: 60,
            unitPriceMinor: 1000,
            discountBasisPoints: 0,
            taxRateBasisPoints: 0,
            netMinor: 60000,
            taxMinor: 0,
            amountMinor: 60000,
            sources: [
              {
                allocationId: "a-1",
                purchaseRequestId: "pr-1",
                requestNumber: "PR-000001",
                requestLineKey: "L1",
                quantityUnits: 60,
              },
            ],
          },
        ],
        subtotalMinor: 60000,
        taxMinor: 0,
        totalMinor: 60000,
        preparedBy: buyer,
        preparedAt: 1,
      },
    ],
    envelopes: [
      {
        purchaseRequestId: "pr-1",
        requestNumber: "PR-000001",
        approvedMinor: 100000,
        committedMinor: 60000,
        exceeded: false,
      },
    ],
  },
};

let stopHistory: (() => void) | undefined;
beforeEach(() => {
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/purchasing");
  stopHistory = trackAppHistory();
  window.history.pushState({}, "", "/en/purchasing/orders/po-1");
  mocks.queries.clear();
  mocks.queries.set(ACCESS, {
    ok: true,
    value: {
      permissions: [
        "procurement.request.own",
        "procurement.sourcing.manage",
        "procurement.order.release",
      ],
    },
  });
  mocks.queries.set(GET_ORDER, order);
});
afterEach(() => {
  cleanup();
  stopHistory?.();
  stopHistory = undefined;
});

const render = (ui: ReactNode, locale: "en" | "th") =>
  renderWithIntl(<NavigationGuardProvider>{ui}</NavigationGuardProvider>, {
    locale,
    workspace: false,
    preserveProviders: true,
  });

it.each(["en", "th"] as const)(
  "keeps the %s new purchase request form accessible",
  async (locale) => {
    const { container } = render(<NewPurchaseRequest />, locale);
    expect(await axe(container)).toHaveNoViolations();
  },
);

it.each(["en", "th"] as const)(
  "keeps the %s purchase order and its revision editor accessible",
  async (locale) => {
    const { container } = render(
      <PurchaseOrderDetail orderId="po-1" />,
      locale,
    );
    expect(await axe(container)).toHaveNoViolations();
    fireEvent.click(
      screen.getByRole("button", {
        name: locale === "en" ? "Change order" : "แก้ไขใบสั่งซื้อ",
      }),
    );
    await screen.findByTestId("purchase-order-editor");
    expect(await axe(container)).toHaveNoViolations();
  },
);

it("closes the authorize dialog from the keyboard and returns focus to its trigger", async () => {
  render(<PurchaseOrderDetail orderId="po-1" />, "en");
  const trigger = screen.getByRole("button", { name: "Authorize revision 1" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toContainElement(document.activeElement as HTMLElement);
  expect(await axe(dialog)).toHaveNoViolations();
  await act(async () => {
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger).toHaveFocus();
});
