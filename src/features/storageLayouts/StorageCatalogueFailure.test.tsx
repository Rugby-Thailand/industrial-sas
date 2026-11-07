import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { scopeKey } from "@/lib/browser/scope";
import { preferences } from "@/lib/browser/storage";
import { QueryErrorBoundary } from "@/components/system/QueryErrorBoundary";
import { ObservabilityProvider } from "@/components/providers/ObservabilityProvider";
import { PageHeader } from "@/components/ui/PageHeader";
import { WorkspaceAccessBoundary } from "@/components/providers/WorkspaceAccessBoundary";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { StorageBuildingCatalogue } from "./StorageLayoutScreens";
import { StorageLocationCatalogue } from "./StorageLocationCatalogue";
import type * as CatalogueStateModule from "./useLocationCatalogueState";
import type { LocationCatalogueState } from "./useLocationCatalogueState";

const mock = vi.hoisted(() => ({
  fail: false,
  ready: true,
  failedWorkspace: false,
  actor: "user",
  pathname: "/en/master-data/storage-layouts",
  owners: 0,
  record: vi.fn(),
  outer: vi.fn(),
  queries: vi.fn(),
  subscriptions: new Map<string, number>(),
  maxSubscriptions: new Map<string, number>(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => mock.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ userId: mock.actor, orgId: "org" }),
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    permissionsReady: mock.ready,
    navigationPermissions: [],
    failed: mock.failedWorkspace,
    readiness: mock.ready ? { kind: "READY_TO_QUERY" } : { kind: "LOADING" },
    selectedWarehouseId: "warehouse-a",
    warehouses: [{ id: "warehouse-a", code: "A", name: "A" }],
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({
    back: () => window.history.back(),
    push: vi.fn(),
    replace: vi.fn(),
  }),
  Link: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./useLocationCatalogueState", async (importOriginal) => {
  const actual = await importOriginal<typeof CatalogueStateModule>();
  return {
    ...actual,
    useLocationCatalogueState: (key: string) => {
      const state = actual.useLocationCatalogueState(key);
      useEffect(() => {
        mock.owners++;
        return () => {
          mock.owners--;
        };
      }, []);
      return state;
    },
  };
});
vi.mock("convex/react", () => ({
  useMutation: () => vi.fn(),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(ref);
    const skipped = args === "skip";
    useEffect(() => {
      if (skipped) return;
      const count = (mock.subscriptions.get(name) ?? 0) + 1;
      mock.subscriptions.set(name, count);
      mock.maxSubscriptions.set(
        name,
        Math.max(count, mock.maxSubscriptions.get(name) ?? 0),
      );
      return () => {
        mock.subscriptions.set(name, (mock.subscriptions.get(name) ?? 0) - 1);
      };
    }, [name, skipped]);
    if (skipped) return undefined;
    mock.queries(name, args);
    if (mock.fail)
      throw new Error("PRIVATE query details must never be logged");
    return {
      ok: true,
      value: { status: "ready", page: [], isDone: true, continueCursor: "" },
    };
  },
}));
const defaults: LocationCatalogueState = {
  view: "cards",
  search: "",
  status: "ALL",
  building: "ALL",
  floor: "ALL",
};
const key = (warehouseId = "warehouse-a", userId = mock.actor) =>
  scopeKey({
    feature: "storage-location-view",
    organizationId: "org",
    userId,
    warehouseId,
  });
function page(warehouseId = "warehouse-a") {
  return (
    <ObservabilityProvider port={{ record: mock.record }}>
      <PageHeader title="Catalogue header" backFallbackHref={null} />
      <QueryErrorBoundary
        resetKey="outer"
        onFailure={mock.outer}
        fallback={() => <p>Outer failure</p>}
      >
        <StorageLocationCatalogue warehouseId={warehouseId}>
          {() => <p>Building cards</p>}
        </StorageLocationCatalogue>
      </QueryErrorBoundary>
    </ObservabilityProvider>
  );
}
const mount = () =>
  renderWithIntl(page(), {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
beforeEach(() => {
  localStorage.clear();
  mock.fail = false;
  mock.ready = true;
  mock.failedWorkspace = false;
  mock.actor = "user";
  mock.pathname = "/en/master-data/storage-layouts";
  mock.record.mockClear();
  mock.outer.mockClear();
  mock.queries.mockClear();
  mock.subscriptions.clear();
  mock.maxSubscriptions.clear();
  window.history.replaceState({}, "", `${mock.pathname}?kept=yes#catalogue`);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  expect(mock.owners).toBe(0);
  expect([...mock.subscriptions.values()].every((count) => count === 0)).toBe(
    true,
  );
  expect(
    [...mock.maxSubscriptions.values()].every((count) => count === 1),
  ).toBe(true);
  vi.restoreAllMocks();
});

it("retains preference-only table search and filters on first query failure with one state owner and one sanitized event", () => {
  preferences.write(key(), {
    ...defaults,
    view: "table",
    search: "saved search",
    status: "ACTIVE",
    floor: "4",
  });
  mock.fail = true;
  const href = window.location.href;
  mount();
  const controls = screen.getByTestId("storage-catalogue-pending");
  expect(
    within(controls).getByRole("button", { name: "All locations" }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(
    within(controls).getByRole("textbox", { name: "Search locations" }),
  ).toHaveValue("saved search");
  expect(within(controls).getByRole("textbox", { name: "Floor" })).toHaveValue(
    "Floor 4",
  );
  for (const control of within(controls).getAllByRole("button"))
    expect(control).toBeDisabled();
  expect(
    screen.getByRole("heading", { name: "Catalogue header" }),
  ).toBeVisible();
  expect(screen.getByTestId("workspace-query-error")).toBeVisible();
  expect(mock.owners).toBe(1);
  expect(mock.record).toHaveBeenCalledTimes(1);
  expect(mock.outer).not.toHaveBeenCalled();
  expect(mock.record.mock.calls[0]![0]).toMatchObject({
    code: "workspace.query.failed",
    severity: "error",
    dimensions: {
      route: "en.master-data.storage-layouts",
    },
  });
  expect(mock.record.mock.calls[0]![0].dimensions).toEqual({
    route: "en.master-data.storage-layouts",
  });
  expect(JSON.stringify(mock.record.mock.calls)).not.toContain("PRIVATE");
  expect(window.location.href).toBe(href);
});
it.each([false, true])(
  "resolves explicit URL intent only for the correct history scope (wrong owner: %s)",
  (wrongOwner) => {
    preferences.write(key(), {
      ...defaults,
      view: "table",
      search: "preference",
    });
    const query = new URLSearchParams({
      locations: JSON.stringify({
        ...defaults,
        view: "table",
        search: "URL intent",
      }),
    });
    window.history.replaceState(
      wrongOwner ? { locationCatalogueScope: key("other") } : {},
      "",
      `${mock.pathname}?${query}#catalogue`,
    );
    mock.fail = true;
    mount();
    expect(
      screen.getByRole("textbox", { name: "Search locations" }),
    ).toHaveValue(wrongOwner ? "preference" : "URL intent");
  },
);
it("retains later intent through a query failure without retrying on query changes and recovers on pathname reset", () => {
  const view = mount();
  fireEvent.click(screen.getByRole("button", { name: "All locations" }));
  expect(mock.owners).toBe(1);
  mock.fail = true;
  view.rerender(page());
  expect(screen.getByTestId("workspace-query-error")).toBeVisible();
  const count = mock.queries.mock.calls.length;
  act(() =>
    window.history.replaceState(
      window.history.state,
      "",
      `${mock.pathname}?unrelated=1#kept`,
    ),
  );
  view.rerender(page());
  expect(mock.queries).toHaveBeenCalledTimes(count);
  expect(mock.record).toHaveBeenCalledTimes(1);
  mock.fail = false;
  mock.pathname = "/th/master-data/storage-layouts";
  view.rerender(page());
  expect(screen.queryByTestId("workspace-query-error")).toBeNull();
  expect(mock.owners).toBe(1);
});
it.each(["warehouse", "actor"] as const)(
  "resets failure and preferences for a changed %s",
  (scope) => {
    preferences.write(key(), { ...defaults, view: "table", search: "old" });
    mock.fail = true;
    const view = mount();
    expect(screen.getByTestId("workspace-query-error")).toBeVisible();
    mock.fail = false;
    if (scope === "actor") mock.actor = "other-user";
    view.rerender(page(scope === "warehouse" ? "warehouse-b" : "warehouse-a"));
    expect(screen.queryByTestId("workspace-query-error")).toBeNull();
    expect(screen.getByText("Building cards")).toBeVisible();
    expect(mock.owners).toBe(1);
  },
);

it.each(["header", "native"] as const)(
  "keeps the actual catalogue header and restores exact origin through %s Back after feature query failure",
  async (kind) => {
    const origin = "/th/finished-goods?search=kept#origin";
    window.history.replaceState({ appNavigationIndex: 0 }, "", origin);
    const stop = trackAppHistory();
    window.history.pushState(
      {},
      "",
      "/en/master-data/storage-layouts?kept=yes#catalogue",
    );
    mock.fail = true;
    const view = renderWithIntl(
      <NavigationGuardProvider>
        <ObservabilityProvider port={{ record: mock.record }}>
          <WorkspaceAccessBoundary>
            <PageHeader title="Catalogue header" backFallbackHref={null} />
            <StorageBuildingCatalogue />
          </WorkspaceAccessBoundary>
        </ObservabilityProvider>
      </NavigationGuardProvider>,
      { locale: "en", workspace: false },
    );
    try {
      expect(screen.getByTestId("workspace-query-error")).toBeVisible();
      expect(
        screen.getByRole("heading", { name: "Catalogue header" }),
      ).toBeVisible();
      expect(mock.record).toHaveBeenCalledTimes(1);
      if (kind === "header")
        fireEvent.click(screen.getByRole("button", { name: "Back" }));
      else act(() => window.history.back());
      await waitFor(() =>
        expect(
          window.location.pathname +
            window.location.search +
            window.location.hash,
        ).toBe(origin),
      );
    } finally {
      view.unmount();
      stop();
    }
  },
);
it("leaves readiness and workspace failures outside the owned feature boundary without mounting a query consumer", () => {
  mock.ready = false;
  const ui = () => (
    <WorkspaceAccessBoundary>
      <PageHeader title="Catalogue header" backFallbackHref={null} />
      <StorageBuildingCatalogue />
    </WorkspaceAccessBoundary>
  );
  const view = renderWithIntl(ui(), {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
  expect(screen.getByTestId("panel-LOADING")).toBeVisible();
  expect(mock.queries).not.toHaveBeenCalled();
  expect(mock.owners).toBe(0);
  mock.failedWorkspace = true;
  view.rerender(ui());
  expect(screen.getByTestId("workspace-query-error")).toBeVisible();
  expect(
    screen.queryByRole("heading", { name: "Catalogue header" }),
  ).toBeNull();
  expect(screen.queryByTestId("storage-catalogue-pending")).toBeNull();
  expect(mock.queries).not.toHaveBeenCalled();
  expect(mock.owners).toBe(0);
});

it.each([
  [
    "th",
    "โหลดรายการอาคารและจุดจัดเก็บไม่สำเร็จ",
    "โหลดหน้านี้ใหม่เพื่อลองอีกครั้ง",
    "โหลดหน้าใหม่",
  ],
  [
    "en",
    "Couldn't load buildings and storage locations",
    "Reload this page to try again.",
    "Reload page",
  ],
] as const)(
  "names the failed catalogue and page reload in %s without changing the disabled intent frame",
  (locale, title, hint, reload) => {
    mock.pathname = `/${locale}/master-data/storage-layouts`;
    window.history.replaceState({}, "", `${mock.pathname}?kept=yes#catalogue`);
    preferences.write(key(), {
      ...defaults,
      search: "retained query",
      status: "ACTIVE",
    });
    mock.fail = true;
    renderWithIntl(page(), {
      locale,
      workspace: false,
      preserveProviders: true,
    });
    expect(screen.getAllByTestId("workspace-query-error")).toHaveLength(1);
    const notice = screen.getByTestId("workspace-query-error");
    expect(notice).toHaveAttribute("role", "alert");
    expect(within(notice).getByText(title, { exact: true })).toBeVisible();
    expect(screen.getAllByText(title, { exact: true })).toHaveLength(1);
    expect(within(notice).getByText(hint, { exact: true })).toBeVisible();
    expect(within(notice).getByRole("button", { name: reload })).toBeEnabled();
    const controls = screen.getByTestId("storage-catalogue-pending");
    expect(within(controls).getByRole("textbox")).toHaveValue("retained query");
    expect(within(controls).getByRole("textbox")).toBeDisabled();
    for (const button of within(controls).getAllByRole("button"))
      expect(button).toBeDisabled();
    expect(mock.record).toHaveBeenCalledTimes(1);
    expect(mock.outer).not.toHaveBeenCalled();
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe(`${mock.pathname}?kept=yes#catalogue`);
  },
);
