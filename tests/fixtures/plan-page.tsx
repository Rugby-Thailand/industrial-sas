/**
 * The pages of planned trucks on the real functions of the server: the plan of
 * the office and the page at the truck. Import it before the screens.
 */
import {
  act,
  configure,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { makeFunctionReference } from "convex/server";
import type { ComponentProps, ReactNode } from "react";
import { expect, vi } from "vitest";

import { refresh, signIn } from "./live-convex";

const who = vi.hoisted(() => ({
  warehouseId: "",
  rights: new Set<string>(),
}));
vi.mock("@/hooks/useCan", () => ({
  useCan: (feature: string, action: string) =>
    who.rights.has(`${feature}.${action}`),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children(who.warehouseId),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => ({
    organization: { timezone: "Asia/Bangkok" },
    readiness: { kind: "READY_TO_QUERY" },
    selectedWarehouseId: who.warehouseId,
    navigationPermissions: ["masterData.customer.read"],
  }),
}));
vi.mock("@/i18n/navigation", () => {
  const go =
    (mode: "pushState" | "replaceState") =>
    (href: string, { locale }: { readonly locale?: string } = {}) =>
      window.history[mode](
        {},
        "",
        `/${locale ?? window.location.pathname.split("/")[1]}${href}`,
      );
  const router = {
    push: go("pushState"),
    replace: go("replaceState"),
    back: () => window.history.back(),
  };
  return {
    Link: (props: ComponentProps<"a">) => <a {...props} />,
    usePathname: () => window.location.pathname.slice(3),
    useRouter: () => router,
  };
});

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { driverCodeRefs } from "@/lib/convex/driverApi";
import {
  dayCheckRefs,
  fetchRefs,
  loadRefs,
  planRefs,
  problemRefs,
} from "@/lib/convex/stockApi";
import type { ChosenFlow } from "../../convex/model/stock/flow";
import { registerTestMutation } from "./convex-mutation";
import { ORG_A } from "./hr-backend";
import { renderWithIntl } from "./intl-render";
import { planWorld } from "./plan-world";
export { nativeBack } from "./native-back";

const MODULES = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../convex/_generated/*.{js,ts}",
      "../../convex/stock/*.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../", "../"), load]),
);
const JOBS = "/en/storage-map/jobs";
const LOCAL = /^\/en\/storage-map/;

// The first answer waits for the server's files, also on a busy machine.
configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 40_000 });

/** An office that plans, on a page that was opened from the jobs. */
export async function planPage(
  flow?: ChosenFlow,
  /** Rights on the server that an administrator does not have by itself. */
  grants: readonly string[] = [],
) {
  const own = await planWorld(flow, { modules: MODULES, grants });
  const { world } = own;
  // One building, as most sites have.
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ARCHIVED" }),
  );
  who.warehouseId = world.warehouseId;
  const mayDo = (...rights: string[]) => {
    who.rights = new Set(rights.map((right) => `stock.${right}`));
  };
  mayDo("handleGoods", "planWork", "changePlaces");
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  /** Holds the next writes until the test lets them through. */
  let gate: Promise<void> | undefined;
  for (const [ref, name] of [
    [planRefs.save, "plans:save"],
    [planRefs.seen, "plans:seen"],
    [planRefs.cancel, "plans:cancel"],
    [loadRefs.put, "loads:put"],
    [loadRefs.takeOff, "loads:takeOff"],
    [loadRefs.leave, "loads:leave"],
    [dayCheckRefs.saveSettings, "dayChecks:saveSettings"],
    [driverCodeRefs.yes, "driverCodes:yes"],
    [driverCodeRefs.no, "driverCodes:no"],
    [fetchRefs.fetch, "fetching:fetch"],
    [problemRefs.report, "problems:report"],
  ] as const)
    registerTestMutation(ref, async (args: Record<string, unknown>) => {
      await gate;
      const answer: unknown = await world.t
        .withIdentity(identity)
        .mutation(makeFunctionReference<"mutation">(`stock/${name}`), args);
      await refresh();
      return answer;
    });
  registerTestMutation(
    driverCodeRefs.make,
    async (args: Record<string, unknown>) => {
      await gate;
      const answer: unknown = await world.t
        .withIdentity(identity)
        .action(
          makeFunctionReference<"action">("stock/driverCodes:make"),
          args,
        );
      await refresh();
      return answer;
    },
  );
  window.localStorage.clear();
  window.history.replaceState({ appNavigationIndex: 0, __NA: true }, "", JOBS);
  const stopHistory = trackAppHistory();
  return {
    ...own,
    ...{ mayDo, stopHistory },
    show(page: ReactNode, path: string, locale: "th" | "en" = "en") {
      window.history.pushState({}, "", `/${locale}/storage-map/${path}`);
      return renderWithIntl(
        <NavigationGuardProvider>{page}</NavigationGuardProvider>,
        { locale, workspace: false },
      );
    },
    /** Somebody else does something meanwhile, and the page hears of it. */
    async meanwhile<T>(work: () => Promise<T>) {
      const value = await work();
      await act(refresh);
      return value;
    },
    holdWrites() {
      let open = () => {};
      gate = new Promise((resolve) => {
        open = resolve;
      });
      return () =>
        act(async () => {
          gate = undefined;
          open();
          await Promise.resolve();
        });
    },
  };
}
export type PlanPageWorld = Awaited<ReturnType<typeof planPage>>;

/** What is behind "/en/storage-map" in the address. */
export const address = () =>
  (window.location.pathname + window.location.search).replace(LOCAL, "");
export const button = (name: string | RegExp) =>
  screen.findByRole("button", { name });
/** Like a finger: a button that waits is tapped once it can be. */
export const press = async (name: string | RegExp) => {
  await waitFor(() =>
    expect(screen.getByRole("button", { name })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name }));
};
/** What a page still does by itself is over before the next test. */
export const settled = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 0)));
