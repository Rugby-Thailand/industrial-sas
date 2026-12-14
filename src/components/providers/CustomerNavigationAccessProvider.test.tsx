import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { NAVIGATION_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";

import {
  CustomerNavigationAccessProvider,
  useCustomerNavigationAccess,
} from "./CustomerNavigationAccessProvider";

const state = vi.hoisted(() => ({
  workspace: { permissionsReady: false, loading: true },
  query: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery_experimental: state.query,
}));
vi.mock("./WorkspaceProvider", () => ({
  useWorkspace: () => state.workspace,
}));

function Access() {
  const { permissions, loading } = useCustomerNavigationAccess();
  return <output>{JSON.stringify({ permissions, loading })}</output>;
}

const renderAccess = () =>
  render(
    <CustomerNavigationAccessProvider>
      <Access />
    </CustomerNavigationAccessProvider>,
  );
const lastArgs = () => state.query.mock.calls.at(-1)?.[0].args;

beforeEach(() => {
  state.query.mockReset();
  state.query.mockReturnValue({ status: "pending" });
});

it("does not subscribe while the workspace read is still loading", () => {
  state.workspace = { permissionsReady: false, loading: true };
  renderAccess();
  expect(lastArgs()).toBe("skip");
  expect(screen.getByRole("status")).toHaveTextContent(
    JSON.stringify({ permissions: [], loading: false }),
  );
});

it("does not subscribe once the workspace grants are ready", () => {
  state.workspace = { permissionsReady: true, loading: false };
  renderAccess();
  expect(lastArgs()).toBe("skip");
});

it("reads customer access when the warehouse read was refused or failed", () => {
  state.workspace = { permissionsReady: false, loading: false };
  state.query.mockReturnValue({
    status: "success",
    data: { ok: true, value: { canManage: false } },
  });
  renderAccess();
  expect(lastArgs()).toEqual({});
  expect(screen.getByRole("status")).toHaveTextContent(
    JSON.stringify({
      permissions: [NAVIGATION_PERMISSION.customers],
      loading: false,
    }),
  );
});
