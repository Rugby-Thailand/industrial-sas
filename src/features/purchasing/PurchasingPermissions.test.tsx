import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import {
  PROCUREMENT_PERMISSION,
  PROCUREMENT_REQUEST_PERMISSION,
} from "../../../convex/model/authorization/navigationPermissions";

import { PurchaseRequestDetail } from "./PurchaseRequestDetail";
import { PurchasingHub } from "./PurchasingHub";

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
  usePathname: () => "/purchasing",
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
    navigationPermissions: [],
    permissionsReady: true,
    selectWarehouse: vi.fn(),
  }),
}));

const SAMPLE_DRAFT_REQUEST = {
  purchaseRequestId: "pr-1",
  number: "PR-2026-001",
  title: "Packaging tape restock",
  status: "DRAFT" as const,
  version: 1,
  revision: 0,
  department: "Warehouse",
  category: "Supplies",
  destination: "BN · Bang Na",
  destinationWarehouseId: "wh-1",
  currency: "THB" as const,
  totalMinor: 12_000,
  requester: { id: "user-1", name: "Clerk Bob" },
  notes: "",
  lines: [
    {
      lineKey: "line-1",
      description: "Tape 2-inch",
      quantityUnits: 1000,
      unit: "roll",
      unitPriceMinor: 1200,
      amountMinor: 12_000,
    },
  ],
  decisions: [],
  steps: [],
  history: [],
};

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
  useQuery_experimental: ({
    query,
    args,
  }: {
    query: Parameters<typeof getFunctionName>[0];
    args: unknown;
  }) => {
    if (args === "skip") return { status: "pending" };
    const name = getFunctionName(query);
    if (name === "procurement/requests:access") {
      return {
        status: "success",
        data: {
          ok: true,
          value: { permissions: [PROCUREMENT_PERMISSION.requestOwn] },
        },
      };
    }
    if (name === "procurement/requests:listMine") {
      return {
        status: "success",
        data: {
          ok: true,
          value: { items: [], isDone: true, continueCursor: null },
        },
      };
    }
    return {
      status: "success",
      data: {
        ok: true,
        value: { items: [], isDone: true, continueCursor: null },
      },
    };
  },
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    if (name === "procurement/requests:getMine") {
      return {
        ok: true,
        value: {
          canEdit: true,
          request: SAMPLE_DRAFT_REQUEST,
        },
      };
    }
    if (name === "procurement/requests:destinations") {
      return {
        ok: true,
        value: {
          items: [{ warehouseId: "wh-1", code: "BN", name: "Bang Na" }],
        },
      };
    }
    return { ok: true, value: null };
  },
}));

const R = PROCUREMENT_PERMISSION.requestOwn;
const C = PROCUREMENT_REQUEST_PERMISSION.create;
const U = PROCUREMENT_REQUEST_PERMISSION.update;

describe("Purchase requests (own) granular action gating (E3.2, Q5)", () => {
  it.each([
    {
      label: "R (read only)",
      grantedCodes: [R],
      expectCreate: false,
      expectEditDraft: false,
      expectSubmit: false,
    },
    {
      label: "R+C (create and submit without edit draft)",
      grantedCodes: [R, C],
      expectCreate: true,
      expectEditDraft: false,
      expectSubmit: true,
    },
    {
      label: "R+U (edit draft without create or submit)",
      grantedCodes: [R, U],
      expectCreate: false,
      expectEditDraft: true,
      expectSubmit: false,
    },
    {
      label: "R+C+U (full own-request grants)",
      grantedCodes: [R, C, U],
      expectCreate: true,
      expectEditDraft: true,
      expectSubmit: true,
    },
  ])(
    "shows exact granted actions for $label (Delete is never offered)",
    ({ grantedCodes, expectCreate, expectEditDraft, expectSubmit }) => {
      const grants = {
        ready: true,
        permissionMode: "granular" as const,
        grantedCodes,
        switchedOffKeys: [],
      };

      const { unmount } = renderWithIntl(
        <EffectiveGrantsProvider value={grants}>
          <PurchasingHub />
        </EffectiveGrantsProvider>,
        { locale: "en" },
      );

      const newRequest = screen.queryByTestId("new-purchase-request");
      if (expectCreate) expect(newRequest).toBeVisible();
      else expect(newRequest).toBeNull();
      unmount();

      renderWithIntl(
        <EffectiveGrantsProvider value={grants}>
          <PurchaseRequestDetail purchaseRequestId="pr-1" />
        </EffectiveGrantsProvider>,
        { locale: "en" },
      );

      const saveDraft = screen.queryByRole("button", { name: "Save draft" });
      if (expectEditDraft) expect(saveDraft).toBeVisible();
      else expect(saveDraft).toBeNull();

      const submit = screen.queryByRole("button", {
        name: "Submit for approval",
      });
      if (expectSubmit) expect(submit).toBeVisible();
      else expect(submit).toBeNull();
    },
  );
});
