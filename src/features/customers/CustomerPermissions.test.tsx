import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { fireEvent, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import { api } from "../../../convex/_generated/api";
import {
  CUSTOMER_RECORD_PERMISSION,
  NAVIGATION_PERMISSION,
} from "../../../convex/model/authorization/navigationPermissions";

import { CustomerCatalogue } from "./CustomerList";
import { CustomerWorkspace } from "./CustomerWorkspace";

const mockState = vi.hoisted(() => ({
  archiveResult: {
    ok: true,
    value: { ok: true, customerId: "cust-1" },
  } as unknown,
}));

vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({
    isLoaded: true,
    userId: "user-1",
    orgId: "org-1",
    sessionId: "sess-1",
  }),
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/master-data/customers",
  Link: ({ href, children, ...rest }: ComponentProps<"a">) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    authenticated: true,
    readiness: { kind: "READY_TO_QUERY" },
    organization: { id: "org-1", name: "Demo Co" },
    warehouses: [{ id: "wh-1", code: "BN", name: "Bang Na" }],
    selectedWarehouseId: "wh-1",
    selectable: true,
    complete: true,
    loading: false,
    failed: false,
    denied: false,
    navigationPermissions: [NAVIGATION_PERMISSION.customers],
    permissionsReady: true,
    selectWarehouse: vi.fn(),
  }),
}));

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useConvex: () => ({
    connectionState: () => ({
      isWebSocketConnected: true,
      hasEverConnected: true,
      connectionCount: 1,
    }),
    subscribeToConnectionState: () => () => undefined,
  }),
  useMutation: getTestMutation,
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    if (name === "customers/catalogue:viewer") {
      return { ok: true, value: { canManage: false } };
    }
    if (name === "customers/linking:reviewSummary") {
      return {
        ok: true,
        value: {
          canViewWarehouseData: false,
          canReview: false,
          unresolvedNameCount: 0,
          unresolvedScanCount: 0,
          hasMore: false,
        },
      };
    }
    if (name === "customers/catalogue:listCustomersPage") {
      return {
        ok: true,
        requestId: "req-list",
        value: {
          status: "ready",
          page: [
            {
              customerId: "cust-1",
              code: "C-001",
              name: "Acme Foods",
              status: "ACTIVE",
              version: 1,
              deliveryAddress: { province: "Bangkok" },
            },
          ],
          isDone: true,
          continueCursor: null,
        },
      };
    }
    if (name === "customers/catalogue:getCustomer") {
      return {
        ok: true,
        requestId: "req-cust",
        value: {
          customerId: "cust-1",
          code: "C-001",
          name: "Acme Foods",
          status: "ACTIVE",
          version: 1,
          deliveryAddress: { province: "Bangkok" },
        },
      };
    }
    if (name === "customers/workspace:getCustomerWorkspace") {
      return {
        ok: true,
        requestId: "req-ws",
        value: {
          access: {
            canViewWarehouseData: false,
            canManage: false,
            canScan: false,
          },
          scopeAvailable: true,
          warehouses: [],
        },
      };
    }
    if (name === "customerLine/groups:viewer") {
      return { ok: true, value: { canRead: false } };
    }
    return { ok: true, value: null };
  },
}));

const R = NAVIGATION_PERMISSION.customers;
const C = CUSTOMER_RECORD_PERMISSION.create;
const U = NAVIGATION_PERMISSION.customerManage;
const D = CUSTOMER_RECORD_PERMISSION.archive;

describe("Customers granular action gating (E3.2, E5.1, E3.4)", () => {
  beforeEach(() => {
    mockState.archiveResult = {
      ok: true,
      value: { ok: true, customerId: "cust-1" },
    };
    registerTestMutation(
      api.customers.writes.archiveCustomer,
      async () => mockState.archiveResult,
    );
  });

  it.each([
    {
      label: "R (read only)",
      grantedCodes: [R],
      switchedOffKeys: [],
      expectCreate: false,
      expectUpdate: false,
      expectArchive: false,
    },
    {
      label: "R+C",
      grantedCodes: [R, C],
      switchedOffKeys: [],
      expectCreate: true,
      expectUpdate: false,
      expectArchive: false,
    },
    {
      label: "R+U",
      grantedCodes: [R, U],
      switchedOffKeys: [],
      expectCreate: false,
      expectUpdate: true,
      expectArchive: false,
    },
    {
      label: "R+D (archive)",
      grantedCodes: [R, D],
      switchedOffKeys: [],
      expectCreate: false,
      expectUpdate: false,
      expectArchive: true,
    },
    {
      label: "R+C+U+D",
      grantedCodes: [R, C, U, D],
      switchedOffKeys: [],
      expectCreate: true,
      expectUpdate: true,
      expectArchive: true,
    },
    {
      label: "R+C+U+D with customers.archive switched off (E5.1)",
      grantedCodes: [R, C, U, D],
      switchedOffKeys: ["customers.archive"],
      expectCreate: true,
      expectUpdate: true,
      expectArchive: false,
    },
  ])(
    "shows exact granted buttons for $label",
    ({
      grantedCodes,
      switchedOffKeys,
      expectCreate,
      expectUpdate,
      expectArchive,
    }) => {
      const grants = {
        ready: true,
        permissionMode: "granular" as const,
        grantedCodes,
        switchedOffKeys,
      };

      const { unmount } = renderWithIntl(
        <EffectiveGrantsProvider value={grants}>
          <CustomerCatalogue />
        </EffectiveGrantsProvider>,
        { locale: "en" },
      );

      const newLink = screen.queryByRole("link", { name: "New customer" });
      if (expectCreate) {
        expect(newLink).toBeVisible();
      } else {
        expect(newLink).toBeNull();
      }
      unmount();

      renderWithIntl(
        <EffectiveGrantsProvider value={grants}>
          <CustomerWorkspace customerId="cust-1" />
        </EffectiveGrantsProvider>,
        { locale: "en" },
      );

      const editLink = screen.queryByRole("link", { name: "Edit" });
      if (expectUpdate) {
        expect(editLink).toBeVisible();
      } else {
        expect(editLink).toBeNull();
      }

      const archiveButton = screen.queryByRole("button", { name: "Archive" });
      if (expectArchive) {
        expect(archiveButton).toBeVisible();
      } else {
        expect(archiveButton).toBeNull();
      }
    },
  );

  it("formats authorization refusals with reason and request ID on archive denial (E3.4)", async () => {
    mockState.archiveResult = {
      ok: false,
      denial: {
        reason: "NO_PERMISSION",
        requestId: "R-CUST-99",
      },
    };
    renderWithIntl(
      <EffectiveGrantsProvider
        value={{
          ready: true,
          permissionMode: "granular",
          grantedCodes: [R, D],
          switchedOffKeys: [],
        }}
      >
        <CustomerWorkspace customerId="cust-1" />
      </EffectiveGrantsProvider>,
      { locale: "en" },
    );

    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    const dialog = screen.getByTestId("customer-lifecycle-dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive" }));

    expect(
      await within(dialog).findByText(
        "You don't have Archive on Customers · R-CUST-99",
      ),
    ).toBeVisible();
  });
});
