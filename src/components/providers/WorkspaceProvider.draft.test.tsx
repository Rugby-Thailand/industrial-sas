import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { getFunctionName } from "convex/server";
import { WorkspaceAccessBoundary } from "./WorkspaceAccessBoundary";
import { NewCustomerForm } from "@/features/customers/CustomerForm";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WAREHOUSE_STORAGE_KEY } from "@/lib/workspace/warehouseStore";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { QueryGate } from "@/components/system/QueryGate";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { WorkspaceProvider, useWorkspace } from "./WorkspaceProvider";

const backend = vi.hoisted(() => ({
  authenticated: true,
  failing: false,
  warehouses: [{ id: "warehouse-a", code: "A", name: "Warehouse A" }],
}));
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({
    isAuthenticated: backend.authenticated,
    isLoading: !backend.authenticated,
  }),
  useQuery_experimental: () =>
    backend.failing
      ? { status: "error", error: new Error("offline") }
      : {
          status: "success",
          data: {
            // The shell bootstrap answer; only its workspace section is read here.
            ok: true,
            requestId: "shell",
            value: {
              workspace: {
                ok: true,
                requestId: "workspace",
                value: {
                  organization: { id: "org", name: "Company" },
                  warehouses: backend.warehouses,
                  navigationPermissions: [
                    "finishedGoods.operations.manage",
                    "masterData.storageLayout.read",
                  ],
                  complete: true,
                },
              },
            },
          },
        },
  useQueries: () => ({}),
  useConvex: () => ({ query: vi.fn() }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "customers/catalogue:viewer"
      ? { ok: true, value: { canManage: true } }
      : undefined,
  useMutation: getTestMutation,
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ userId: "user-a", orgId: "org-a" }),
}));
vi.mock("./EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).effectiveGrantsModule(
    original,
    () => ["masterData.customer.read", "masterData.customer.create"],
  ),
);
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({
    back: () => window.history.back(),
    replace: vi.fn(),
    push: vi.fn(),
  }),
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));
let stop: () => void;
beforeEach(() => {
  backend.authenticated = true;
  backend.failing = false;
  window.localStorage.clear();
  backend.warehouses = [{ id: "warehouse-a", code: "A", name: "Warehouse A" }];
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/products",
  );
  stop = trackAppHistory();
  window.history.pushState({}, "", "/en/finished-goods/products/new");
});
afterEach(() => stop());
function Current() {
  const workspace = useWorkspace();
  return (
    <output data-testid="current">
      {workspace.selectedWarehouseId ?? "none"}
    </output>
  );
}
// Any form that belongs to one warehouse, reduced to its unsaved text.
function WarehouseFields() {
  const [name, setName] = useState("");
  useNavigationDraft({
    dirty: name !== "",
    pending: false,
    discard: () => setName(""),
  });
  return (
    <input
      aria-label="Item name"
      value={name}
      onChange={(event) => setName(event.target.value)}
    />
  );
}
const WarehouseForm = () => (
  <QueryGate scope="WAREHOUSE">
    {(warehouseId) => <WarehouseFields key={warehouseId} />}
  </QueryGate>
);
function Caller() {
  return (
    <WorkspaceProvider>
      <NavigationGuardProvider>
        <Current />
        <WarehouseForm />
      </NavigationGuardProvider>
    </WorkspaceProvider>
  );
}
it("retains the unsaved draft when a second warehouse is granted", async () => {
  const view = renderWithIntl(<Caller />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  expect(screen.getByTestId("current")).toHaveTextContent("warehouse-a");
  const input = screen.getByRole("textbox", { name: /Item name/ });
  fireEvent.input(input, { target: { value: "Unsaved item" } });
  backend.warehouses = [
    ...backend.warehouses,
    { id: "warehouse-b", code: "B", name: "Warehouse B" },
  ];
  view.rerender(<Caller />);
  await waitFor(() =>
    expect(screen.getByTestId("current")).toHaveTextContent("warehouse-a"),
  );
  expect(screen.queryAllByRole("dialog").length).toBe(0);
  const retainedFields = screen.queryAllByDisplayValue("Unsaved item").length;
  expect(retainedFields).toBe(1);
});
it("retains an explicitly selected warehouse draft when access expands", () => {
  window.localStorage.setItem(WAREHOUSE_STORAGE_KEY, "warehouse-a");
  const view = renderWithIntl(<Caller />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  fireEvent.input(screen.getByRole("textbox", { name: /Item name/ }), {
    target: { value: "Retained item" },
  });
  backend.warehouses = [
    ...backend.warehouses,
    { id: "warehouse-b", code: "B", name: "Warehouse B" },
  ];
  view.rerender(<Caller />);
  expect(screen.queryAllByDisplayValue("Retained item").length).toBe(1);
});

it("still guards a cross-tab choice after retaining the implicit warehouse", async () => {
  const view = renderWithIntl(<Caller />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  fireEvent.input(screen.getByRole("textbox", { name: /Item name/ }), {
    target: { value: "This tab's item" },
  });
  backend.warehouses = [
    ...backend.warehouses,
    { id: "warehouse-b", code: "B", name: "Warehouse B" },
  ];
  view.rerender(<Caller />);
  act(() => {
    window.localStorage.setItem(WAREHOUSE_STORAGE_KEY, "warehouse-b");
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: WAREHOUSE_STORAGE_KEY,
        newValue: "warehouse-b",
        storageArea: window.localStorage,
      }),
    );
  });
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByTestId("current")).toHaveTextContent("warehouse-a");
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.getByDisplayValue("This tab's item")).toBeVisible();
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
});

it("does not retain an implicit warehouse after its authorization is revoked", () => {
  const view = renderWithIntl(<Caller />, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  backend.warehouses = [
    { id: "warehouse-b", code: "B", name: "Warehouse B" },
    { id: "warehouse-c", code: "C", name: "Warehouse C" },
  ];
  view.rerender(<Caller />);
  expect(screen.getByTestId("current")).toHaveTextContent("none");
  expect(
    screen.queryByRole("textbox", { name: /Item name/ }),
  ).not.toBeInTheDocument();
});

it.each([
  ["warehouse", "auth", /Item name/],
  ["warehouse", "workspace read", /Item name/],
  ["customer", "auth", /Customer name/],
] as const)(
  "restores the %s draft after a same-session %s interruption",
  (form, interruption, name) => {
    if (form === "customer")
      window.history.replaceState({}, "", "/en/master-data/customers/new");
    const make = () => (
      <WorkspaceProvider>
        <NavigationGuardProvider>
          <WorkspaceAccessBoundary>
            {form === "warehouse" ? <WarehouseForm /> : <NewCustomerForm />}
          </WorkspaceAccessBoundary>
        </NavigationGuardProvider>
      </WorkspaceProvider>
    );
    const view = renderWithIntl(make(), {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    const field = screen.getByRole("textbox", { name });
    fireEvent.input(field, { target: { value: "Unsaved fixture" } });
    expect(field).toHaveValue("Unsaved fixture");
    backend.authenticated = interruption !== "auth";
    backend.failing = interruption === "workspace read";
    view.rerender(make());
    expect(screen.queryByRole("textbox", { name })).toBeNull();
    const departure = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(departure);
    expect(departure.defaultPrevented).toBe(true);
    backend.authenticated = true;
    backend.failing = false;
    view.rerender(make());
    expect(screen.getByRole("textbox", { name })).toHaveValue(
      "Unsaved fixture",
    );
  },
);
