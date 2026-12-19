import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  WAREHOUSE_STORAGE_KEY,
  writeStoredWarehouse,
} from "@/lib/workspace/warehouseStore";

import {
  failedSection,
  shellBootstrap,
} from "../../../tests/fixtures/shell-bootstrap";

import { shellBootstrapRef } from "./shellBootstrap";
import { useWorkspace, WorkspaceProvider } from "./WorkspaceProvider";

const { useConvexAuthMock, useQueryExperimentalMock } = vi.hoisted(() => ({
  useConvexAuthMock: vi.fn(),
  useQueryExperimentalMock: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useConvexAuth: useConvexAuthMock,
  useQuery_experimental: useQueryExperimentalMock,
}));

const workspaceOutcome = {
  ok: true as const,
  requestId: "req_workspace",
  value: {
    organization: { id: "org_1", name: "Siam Industrial" },
    warehouses: [
      { id: "wh_bpu", code: "BPU", name: "Bang Pu" },
      { id: "wh_lph", code: "LPH", name: "Lamphun" },
    ],
    navigationPermissions: [
      "reporting.dashboard.read",
      "inventory.balance.read",
    ],
    complete: true,
  },
};

function Consumer({ index }: { readonly index: number }) {
  const workspace = useWorkspace();
  return (
    <span data-testid={`consumer-${index}`}>
      {workspace.selectedWarehouseId ?? "none"}
    </span>
  );
}

function State() {
  const workspace = useWorkspace();
  return (
    <span data-testid="workspace-state">
      {JSON.stringify({
        complete: workspace.complete,
        denied: workspace.denied,
        ...(workspace.failed ? { failed: true } : {}),
        loading: workspace.loading,
        organization: workspace.organization?.id,
        navigationPermissions: workspace.navigationPermissions,
        permissionsReady: workspace.permissionsReady,
        warehouses: workspace.warehouses.map((warehouse) => warehouse.id),
      })}
    </span>
  );
}

const consumers = (count: number) =>
  Array.from({ length: count }, (_, index) => (
    <Consumer key={index} index={index} />
  ));

describe("the workspace provider", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useConvexAuthMock.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
    });
    useQueryExperimentalMock.mockReturnValue({
      status: "success",
      data: shellBootstrap({ workspace: workspaceOutcome }),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("subscribes to storage once for the screen", () => {
    const addEventListener = vi.spyOn(window, "addEventListener");
    render(<WorkspaceProvider>{consumers(20)}</WorkspaceProvider>);

    expect(
      addEventListener.mock.calls.filter(([type]) => type === "storage"),
    ).toHaveLength(1);
  });

  it("restores a server-approved warehouse", () => {
    window.localStorage.setItem(WAREHOUSE_STORAGE_KEY, "wh_lph");
    render(<WorkspaceProvider>{consumers(2)}</WorkspaceProvider>);

    expect(screen.getByTestId("consumer-1")).toHaveTextContent("wh_lph");
  });

  it("follows a warehouse switch", () => {
    render(<WorkspaceProvider>{consumers(2)}</WorkspaceProvider>);

    act(() => writeStoredWarehouse("wh_bpu"));

    expect(screen.getByTestId("consumer-0")).toHaveTextContent("wh_bpu");
  });

  it("skips the tenant query while authentication is loading", () => {
    useConvexAuthMock.mockReturnValue({
      isAuthenticated: false,
      isLoading: true,
    });

    render(
      <WorkspaceProvider>
        <State />
      </WorkspaceProvider>,
    );

    expect(useQueryExperimentalMock.mock.calls.at(-1)?.[0]).toEqual({
      query: shellBootstrapRef,
      args: "skip",
    });
    expect(screen.getByTestId("workspace-state")).toHaveTextContent(
      JSON.stringify({
        complete: true,
        denied: false,
        loading: true,
        navigationPermissions: [],
        permissionsReady: false,
        warehouses: [],
      }),
    );
  });

  it("skips the tenant query for a signed-out session without reporting denial", () => {
    useConvexAuthMock.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
    });

    render(
      <WorkspaceProvider>
        <State />
      </WorkspaceProvider>,
    );

    expect(useQueryExperimentalMock.mock.calls.at(-1)?.[0]).toEqual({
      query: shellBootstrapRef,
      args: "skip",
    });
    expect(screen.getByTestId("workspace-state")).toHaveTextContent(
      JSON.stringify({
        complete: true,
        denied: false,
        loading: false,
        navigationPermissions: [],
        permissionsReady: false,
        warehouses: [],
      }),
    );
  });

  it("exposes loading without inventing workspace data once authenticated", () => {
    useQueryExperimentalMock.mockReturnValue({ status: "pending" });

    render(
      <WorkspaceProvider>
        <State />
      </WorkspaceProvider>,
    );

    expect(useQueryExperimentalMock.mock.calls.at(-1)?.[0]).toEqual({
      query: shellBootstrapRef,
      args: {},
    });
    expect(screen.getByTestId("workspace-state")).toHaveTextContent(
      JSON.stringify({
        complete: true,
        denied: false,
        loading: true,
        navigationPermissions: [],
        permissionsReady: false,
        warehouses: [],
      }),
    );
  });

  it("exposes an authenticated workspace result", () => {
    render(
      <WorkspaceProvider>
        <State />
      </WorkspaceProvider>,
    );

    expect(screen.getByTestId("workspace-state")).toHaveTextContent(
      JSON.stringify({
        complete: true,
        denied: false,
        loading: false,
        organization: "org_1",
        navigationPermissions: [
          "reporting.dashboard.read",
          "inventory.balance.read",
        ],
        permissionsReady: true,
        warehouses: ["wh_bpu", "wh_lph"],
      }),
    );
  });

  it("keeps the resolved workspace and its subscription while the session token refreshes", () => {
    useConvexAuthMock.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
      isRefreshing: true,
    });

    render(
      <WorkspaceProvider>
        <State />
      </WorkspaceProvider>,
    );

    expect(useQueryExperimentalMock.mock.calls.at(-1)?.[0]).toEqual({
      query: shellBootstrapRef,
      args: {},
    });
    expect(screen.getByTestId("workspace-state")).toHaveTextContent(
      JSON.stringify({
        complete: true,
        denied: false,
        loading: false,
        organization: "org_1",
        navigationPermissions: [
          "reporting.dashboard.read",
          "inventory.balance.read",
        ],
        permissionsReady: true,
        warehouses: ["wh_bpu", "wh_lph"],
      }),
    );
  });

  it("reports a tenant denial only after authentication succeeds", () => {
    useQueryExperimentalMock.mockReturnValue({
      status: "success",
      data: {
        ok: false,
        error: { code: "FORBIDDEN", message: "Access denied" },
        requestId: "req_denied",
      },
    });

    render(
      <WorkspaceProvider>
        <State />
      </WorkspaceProvider>,
    );

    expect(screen.getByTestId("workspace-state")).toHaveTextContent(
      JSON.stringify({
        complete: true,
        denied: true,
        loading: false,
        navigationPermissions: [],
        permissionsReady: false,
        warehouses: [],
      }),
    );
  });

  it("contains a transient backend failure instead of throwing from the workspace root", () => {
    useQueryExperimentalMock.mockReturnValue({
      status: "error",
      error: new Error("Your request timed out performing system operations."),
    });

    render(
      <WorkspaceProvider>
        <State />
      </WorkspaceProvider>,
    );

    expect(useQueryExperimentalMock).toHaveBeenCalledWith({
      query: shellBootstrapRef,
      args: {},
    });
    expect(screen.getByTestId("workspace-state")).toHaveTextContent(
      '"failed":true',
    );
  });

  it("reports a refused workspace section as denied", () => {
    useQueryExperimentalMock.mockReturnValue({
      status: "success",
      data: shellBootstrap({ hrAccess: { ok: true, value: {} } }),
    });

    render(
      <WorkspaceProvider>
        <State />
      </WorkspaceProvider>,
    );

    expect(screen.getByTestId("workspace-state")).toHaveTextContent(
      '"denied":true',
    );
  });

  it("contains a failed workspace section as a failure with its code", () => {
    useQueryExperimentalMock.mockReturnValue({
      status: "success",
      data: shellBootstrap({ workspace: failedSection("INTERNAL_ERROR") }),
    });

    render(
      <WorkspaceProvider>
        <State />
      </WorkspaceProvider>,
    );

    expect(screen.getByTestId("workspace-state")).toHaveTextContent(
      '"failed":true',
    );
  });

  function QueryWarehouse() {
    const workspace = useWorkspace();
    return (
      <span data-testid="query-warehouse">
        {`${workspace.readiness.kind}:${workspace.queryWarehouseId ?? "none"}:${workspace.selectedWarehouseId ?? "none"}`}
      </span>
    );
  }

  it("offers the stored warehouse to reads while the workspace read is pending, then keeps it once accepted", () => {
    window.localStorage.setItem(WAREHOUSE_STORAGE_KEY, "wh_lph");
    useQueryExperimentalMock.mockReturnValue({ status: "pending" });
    const view = render(
      <WorkspaceProvider>
        <QueryWarehouse />
      </WorkspaceProvider>,
    );
    expect(screen.getByTestId("query-warehouse")).toHaveTextContent(
      "LOADING:wh_lph:none",
    );

    useQueryExperimentalMock.mockReturnValue({
      status: "success",
      data: shellBootstrap({ workspace: workspaceOutcome }),
    });
    view.rerender(
      <WorkspaceProvider>
        <QueryWarehouse />
      </WorkspaceProvider>,
    );
    expect(screen.getByTestId("query-warehouse")).toHaveTextContent(
      "READY_TO_QUERY:wh_lph:wh_lph",
    );
  });

  it("switches reads to the server's answer when it rejects the stored warehouse", () => {
    window.localStorage.setItem(WAREHOUSE_STORAGE_KEY, "wh_revoked");
    useQueryExperimentalMock.mockReturnValue({ status: "pending" });
    const view = render(
      <WorkspaceProvider>
        <QueryWarehouse />
      </WorkspaceProvider>,
    );
    expect(screen.getByTestId("query-warehouse")).toHaveTextContent(
      "LOADING:wh_revoked:none",
    );

    useQueryExperimentalMock.mockReturnValue({
      status: "success",
      data: shellBootstrap({
        workspace: {
          ...workspaceOutcome,
          value: {
            ...workspaceOutcome.value,
            warehouses: [workspaceOutcome.value.warehouses[0]],
          },
        },
      }),
    });
    view.rerender(
      <WorkspaceProvider>
        <QueryWarehouse />
      </WorkspaceProvider>,
    );
    // The only warehouse the member may open replaces the revoked choice.
    expect(screen.getByTestId("query-warehouse")).toHaveTextContent(
      "READY_TO_QUERY:wh_bpu:wh_bpu",
    );

    useQueryExperimentalMock.mockReturnValue({
      status: "success",
      data: shellBootstrap(),
    });
    view.rerender(
      <WorkspaceProvider>
        <QueryWarehouse />
      </WorkspaceProvider>,
    );
    expect(screen.getByTestId("query-warehouse")).toHaveTextContent(
      "DENIED:none:none",
    );
  });

  it("offers no warehouse before authentication settles", () => {
    window.localStorage.setItem(WAREHOUSE_STORAGE_KEY, "wh_lph");
    useConvexAuthMock.mockReturnValue({
      isAuthenticated: false,
      isLoading: true,
    });
    render(
      <WorkspaceProvider>
        <QueryWarehouse />
      </WorkspaceProvider>,
    );
    expect(screen.getByTestId("query-warehouse")).toHaveTextContent(
      "LOADING:none:none",
    );
  });
});
