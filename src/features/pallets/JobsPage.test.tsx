/** A link to a job of another warehouse, on the real functions of the server. */
import {
  act,
  configure,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { refused, signIn } from "@tests/fixtures/live-convex";

/** The warehouse switcher: what is chosen, and who listens. */
const shell = vi.hoisted(() => ({
  chosen: "",
  warehouses: [] as { id: string }[],
  listeners: new Set<() => void>(),
}));
const choose = (id: string) => {
  shell.chosen = id;
  for (const listener of shell.listeners) listener();
};
const useChosen = () =>
  useSyncExternalStore(
    (listener) => {
      shell.listeners.add(listener);
      return () => shell.listeners.delete(listener);
    },
    () => shell.chosen,
  );
vi.mock("@/hooks/useCan", () => ({ useCan: () => false }));
vi.mock("@/components/providers/WorkspaceProvider", async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => ({
    organization: { timezone: "Asia/Bangkok" },
    navigationPermissions: [],
    warehouses: shell.warehouses,
    selectedWarehouseId: useChosen(),
    selectWarehouse: choose,
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  usePathname: () => window.location.pathname.slice(3),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children(useChosen()),
}));

import { palletJobPath } from "@/lib/storageMapPaths";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "@tests/fixtures/convex-tenant-world";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { insertPackJob } from "@tests/fixtures/pack-jobs";
import { JobsPage } from ".";

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 40_000 });
const MODULES = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../../convex/_generated/*.{js,ts}",
      "../../../convex/stock/*.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../../", "../"), load]),
);

let world: ConvexTenantWorld;
beforeEach(async () => {
  world = await createConvexTenantWorld(MODULES);
  const { identities } = await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
  });
  await world.t.run((ctx) =>
    ctx.db.patch(identities.membershipA, { scopeMode: "ORG_WIDE" }),
  );
  signIn(world, { subject: "user_fixture_a", org_id: ORG_A });
  const { alphaA, bravoA } = world.warehouses;
  shell.warehouses = [{ id: alphaA }, { id: bravoA }];
  shell.chosen = alphaA;
});
afterEach(async () => {
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
});

const open = (path: string) => {
  window.history.replaceState({ appNavigationIndex: 0 }, "", `/en${path}`);
  return renderWithIntl(<JobsPage />, { locale: "en", workspace: false });
};
const row = (number: string) =>
  screen.findByRole("button", { name: new RegExp(number) });

it("opens the job in its own warehouse, and lets go of it when another is chosen", async () => {
  const { alphaA, bravoA } = world.warehouses;
  await insertPackJob(world, "FO-HERE");
  const there = await insertPackJob(world, "FO-THERE", { warehouseId: bravoA });
  open(palletJobPath(there, bravoA));
  expect(await row("FO-THERE")).toHaveAttribute("aria-expanded", "true");
  expect(shell.chosen).toBe(bravoA);
  expect(screen.queryByRole("button", { name: /FO-HERE/ })).toBeNull();

  act(() => choose(alphaA));
  expect(await row("FO-HERE")).toBeVisible();
  await waitFor(() =>
    expect(window.location.search).not.toContain("warehouseId"),
  );
  expect(shell.chosen).toBe(alphaA);
});

it("stays in the chosen warehouse without one in the link, or with one that is not theirs", async () => {
  await insertPackJob(world, "FO-HERE");
  const { unmount } = open("/storage-map/jobs");
  fireEvent.click(await row("FO-HERE"));
  expect(await row("FO-HERE")).toHaveAttribute("aria-expanded", "true");
  unmount();
  open(`/storage-map/jobs?warehouseId=${world.warehouses.alphaB}`);
  expect(await row("FO-HERE")).toBeVisible();
  expect(shell.chosen).toBe(world.warehouses.alphaA);
});
