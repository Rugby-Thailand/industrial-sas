import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { fireEvent, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import { SCAN_RECORDS_PERMISSION } from "../../../../convex/model/authorization/navigationPermissions";

import { JobScanRecordsScreen } from "./JobScanRecords";

const mocks = vi.hoisted(() => ({ deleteJobScans: vi.fn() }));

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
  usePathname: () => "/finished-goods/scan/records",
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

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useConvex: () => ({
    action: vi.fn(),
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
    if (name === "finishedGoods/jobScans:listJobScans") {
      return {
        ok: true,
        requestId: "req-scans",
        value: {
          items: [
            {
              id: "scan-1",
              version: 1,
              factoryOrder: "FO-1001",
              productBarcodeText: "BAR-1001",
              partName: "Carton A",
              quantity: 50,
              mapped: true,
              locationCode: "A1-01",
              locationName: "Zone A",
              locationText: "A1-01",
              source: "BARCODE",
              createdAt: Date.UTC(2026, 11, 8, 9, 0),
            },
          ],
          isDone: true,
          continueCursor: null,
        },
      };
    }
    return {
      ok: true,
      value: { items: [], isDone: true, continueCursor: null },
    };
  },
}));

const R = SCAN_RECORDS_PERMISSION.read;
const C = SCAN_RECORDS_PERMISSION.create;
const U = SCAN_RECORDS_PERMISSION.update;
const D = SCAN_RECORDS_PERMISSION.delete;

describe("Scanned records granular action gating (E3.2, E5.1)", () => {
  it.each([
    {
      label: "R (read only)",
      grantedCodes: [R],
      switchedOffKeys: [],
      expectCreate: false,
      expectUpdate: false,
      expectDelete: false,
    },
    {
      label: "R+C",
      grantedCodes: [R, C],
      switchedOffKeys: [],
      expectCreate: true,
      expectUpdate: false,
      expectDelete: false,
    },
    {
      label: "R+U",
      grantedCodes: [R, U],
      switchedOffKeys: [],
      expectCreate: false,
      expectUpdate: true,
      expectDelete: false,
    },
    {
      label: "R+D",
      grantedCodes: [R, D],
      switchedOffKeys: [],
      expectCreate: false,
      expectUpdate: false,
      expectDelete: true,
    },
    {
      label: "R+C+U+D",
      grantedCodes: [R, C, U, D],
      switchedOffKeys: [],
      expectCreate: true,
      expectUpdate: true,
      expectDelete: true,
    },
    {
      label: "R+C+U+D with finishedGoods.scanRecords switched off (E5.1)",
      grantedCodes: [R, C, U, D],
      switchedOffKeys: ["finishedGoods.scanRecords"],
      expectCreate: false,
      expectUpdate: false,
      expectDelete: false,
    },
  ])(
    "shows exact granted actions for $label",
    ({
      grantedCodes,
      switchedOffKeys,
      expectCreate,
      expectUpdate,
      expectDelete,
    }) => {
      renderWithIntl(
        <EffectiveGrantsProvider
          value={{
            ready: true,
            permissionMode: "granular",
            grantedCodes,
            switchedOffKeys,
          }}
        >
          <JobScanRecordsScreen />
        </EffectiveGrantsProvider>,
        { locale: "en" },
      );

      // Create: Scan job tickets
      const scanLink = screen.queryByTestId("scan-job-tickets-action");
      if (expectCreate) expect(scanLink).toBeVisible();
      else expect(scanLink).toBeNull();

      // Update: Change location & Record actions menu (Correct ticket details)
      const changeLocation = screen.queryByRole("button", {
        name: "Change location for FO-1001",
      });
      const recordActions = screen.queryByRole("button", {
        name: "Actions for record FO-1001",
      });
      if (expectUpdate) {
        expect(changeLocation).toBeVisible();
        expect(recordActions).toBeVisible();
      } else {
        expect(changeLocation).toBeNull();
        expect(recordActions).toBeNull();
      }

      // Delete: Delete record button
      const deleteButton = screen.queryByRole("button", {
        name: "Delete record FO-1001",
      });
      if (expectDelete) expect(deleteButton).toBeVisible();
      else expect(deleteButton).toBeNull();
    },
  );
});

describe("Scanned records refusals name the action and feature (E3.4)", () => {
  beforeEach(() => {
    mocks.deleteJobScans.mockReset();
    registerTestMutation(fgRefs.deleteJobScans, mocks.deleteJobScans);
  });

  function deleteWith(denial: Record<string, string>, locale: "en" | "th") {
    mocks.deleteJobScans.mockResolvedValue({
      ok: false,
      requestId: "R-7F3A",
      denial: {
        kind: "AUTHORIZATION_DENIED",
        code: "AUTHORIZATION_DENIED",
        requestId: "R-7F3A",
        ...denial,
      },
    });
    renderWithIntl(
      <EffectiveGrantsProvider
        value={{
          ready: true,
          permissionMode: "granular",
          grantedCodes: [R, D],
          switchedOffKeys: [],
        }}
      >
        <JobScanRecordsScreen />
      </EffectiveGrantsProvider>,
      { locale },
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: locale === "en" ? "Delete record FO-1001" : /FO-1001/,
      }),
    );
    const dialog = screen.getByRole("dialog");
    const buttons = within(dialog).getAllByRole("button");
    fireEvent.click(buttons[buttons.length - 1]!);
    return dialog;
  }

  it("shows the refused Delete with the request ID", async () => {
    const dialog = deleteWith({ reason: "NO_PERMISSION" }, "en");
    expect(
      await within(dialog).findByText(
        "You don't have Delete on Scanned records · R-7F3A",
      ),
    ).toBeVisible();
    expect(mocks.deleteJobScans).toHaveBeenCalledTimes(1);
  });

  it("names the refusal in Thai", async () => {
    const dialog = deleteWith({ reason: "NO_PERMISSION" }, "th");
    expect(
      await within(dialog).findByText(/^คุณไม่มีสิทธิ์.+ · R-7F3A$/),
    ).toBeVisible();
  });

  it("names the action when the server keeps the reason to itself", async () => {
    const dialog = deleteWith({}, "en");
    expect(
      await within(dialog).findByText(
        "Delete on Scanned records was refused · R-7F3A",
      ),
    ).toBeVisible();
  });
});
