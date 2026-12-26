/** The jobs page on the real functions of the server, as a person uses it. */
import {
  act,
  configure,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { makeFunctionReference } from "convex/server";
import { axe } from "jest-axe";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { refresh, refused, signIn } from "@tests/fixtures/live-convex";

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
    navigationPermissions: ["masterData.customer.read"],
  }),
}));
vi.mock("@/i18n/navigation", () => {
  const go = (mode: "pushState" | "replaceState") => (href: string) =>
    window.history[mode](
      {},
      "",
      `/${window.location.pathname.split("/")[1]}${href}`,
    );
  const router = { push: go("pushState"), replace: go("replaceState") };
  return {
    Link: (props: ComponentProps<"a">) => <a {...props} />,
    usePathname: () => window.location.pathname.slice(3),
    useRouter: () => router,
  };
});

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { packJobRefs } from "@/lib/convex/stockApi";
import { ORG_A } from "@tests/fixtures/hr-backend";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "@tests/fixtures/convex-tenant-world";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { insertPackJob } from "@tests/fixtures/pack-jobs";
import { addDays } from "../../../convex/model/hr/calendar";
import { JobsScreen } from ".";

// The first answer waits for the server's files, also on a busy machine.
configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 40_000 });

const MODULES = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../../convex/_generated/*.{js,ts}",
      "../../../convex/stock/*.ts",
      "../../../convex/customers/linking.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../../", "../"), load]),
);
const ORIGIN = "/en/storage-map?at=A-01#spot";
const PAGE = "/en/storage-map/jobs?from=map#list";
const today = () =>
  new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const inDays = (days: number) => addDays(today(), days);
const dayText = (day: string) => {
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" }).format(
      new Date(`${day}T00:00:00Z`),
    );
  return {
    full: part({ weekday: "short", day: "numeric", month: "short" }),
    short: part({ weekday: "short", day: "numeric" }),
  };
};

let world: ConvexTenantWorld;
let stopHistory: () => void;
/** Holds the answer of the next writes until the test lets them through. */
let hold: Promise<void> | undefined;

beforeEach(async () => {
  world = await createConvexTenantWorld(MODULES);
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  who.warehouseId = world.warehouses.alphaA;
  who.rights = new Set(["stock.planWork", "customers.read"]);
  hold = undefined;
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  for (const name of ["create", "change", "finish"] as const)
    registerTestMutation(
      packJobRefs[name],
      async (args: Record<string, unknown>) => {
        await hold;
        const answer: unknown = await world.t
          .withIdentity(identity)
          .mutation(
            makeFunctionReference<"mutation">(`stock/jobs:${name}`),
            args,
          );
        await refresh();
        return answer;
      },
    );
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    ORIGIN,
  );
  stopHistory = trackAppHistory();
  window.history.pushState({}, "", PAGE);
});
afterEach(async () => {
  stopHistory();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
});

const job = (
  number: string,
  days: number,
  fields: Parameters<typeof insertPackJob>[2] = {},
) =>
  insertPackJob(world, number, {
    ordered: 900,
    perPallet: 300,
    deliveryOn: inDays(days),
    ...fields,
  });
const LOSE = "Discard changes";
const url = () =>
  window.location.pathname + window.location.search + window.location.hash;
const show = () =>
  renderWithIntl(
    <NavigationGuardProvider>
      <JobsScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
const row = (number: string) =>
  screen.findByRole("button", { name: new RegExp(number) });
const press = (name: string | RegExp, area: HTMLElement = document.body) =>
  fireEvent.click(within(area).getByRole("button", { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const nativeBack = () =>
  act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 35));
  });
/** Opens the form and fills in everything but the number. */
async function fillForm() {
  press("Add a job");
  const form = await screen.findByRole("dialog", { name: "Add a job" });
  const customer = within(form).getByRole("combobox");
  await waitFor(() => expect(customer).toBeEnabled());
  fireEvent.click(customer);
  fireEvent.click(await screen.findByRole("option", { name: /Siam Print/ }));
  fireEvent.click(
    await within(form).findByRole("button", { name: /Print box/ }),
  );
  type("Pieces", "2500");
  type("On a pallet", "1000");
  type("Leaves on", inDays(3));
  return form;
}

it("puts every open job under its day, late ones first, and counts its pallets", async () => {
  await job("FO-LATE", -2);
  await job("FO-TODAY", 0, {
    ordered: 1500,
    here: 600,
    palletsHere: 2,
    left: 300,
    palletsLeft: 1,
  });
  await job("FO-BIG", 4, { ordered: 9000 });
  await job("FO-CLOSED", 0, { status: "CLOSED", closedAt: Date.now() });
  show();
  const late = await screen.findByRole("region", {
    name: `Late, ${dayText(inDays(-2)).full}`,
  });
  expect(within(late).getByText(/FO-LATE/)).toBeVisible();
  expect(
    screen.getAllByRole("region").map((day) => day.textContent),
  ).toMatchObject([
    expect.stringContaining("FO-LATE"),
    expect.stringContaining("FO-TODAY"),
    expect.stringContaining("FO-BIG"),
  ]);
  expect(await row("FO-TODAY")).toHaveTextContent("900 of 1,500 packed");
  // One place for desks and one for phones: only one is seen at a time.
  expect(
    screen.getAllByRole("img", {
      name: "1 left, 2 here, and 2 to make",
      hidden: true,
    }),
  ).toHaveLength(2);
  expect(
    screen.getAllByRole("img", { name: "30 to make", hidden: true })[0],
  ).toHaveTextContent("30");
  expect(screen.queryByText(/FO-CLOSED/)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("tab", { name: /Late/ }));
  expect(screen.getAllByRole("region")).toHaveLength(1);
  expect(screen.getByText(/FO-LATE/)).toBeVisible();
});

it("adds a job, asking for what is missing, and takes the person to it", async () => {
  await job("FO-1", 1);
  show();
  await row("FO-1");
  press("Add a job");
  const form = await screen.findByRole("dialog", { name: "Add a job" });
  press("Add a job", form);
  expect(screen.getByRole("alert")).toHaveTextContent("Enter the job number.");
  press("Close", form);
  await waitFor(() => expect(form).not.toBeInTheDocument());

  const again = await fillForm();
  // Three pallets for 2,500 pieces of 1,000.
  expect(
    within(again).getByRole("img", { name: "3 to make" }),
  ).toBeInTheDocument();
  type("Job number", " FO-2 ");
  press("Add a job", again);
  const added = await row("FO-2");
  await waitFor(() => expect(again).not.toBeInTheDocument());
  expect(screen.getByText("FO-2 is added.")).toBeVisible();
  expect(added).toHaveAttribute("aria-expanded", "true");
  await waitFor(() => expect(added).toHaveFocus());
  expect(url()).toMatch(/^\/en\/storage-map\/jobs\?from=map&job=[^&]+#list$/);
});

it("refuses a number that is there and opens that job", async () => {
  const known = await job("FO-1", 1);
  show();
  await row("FO-1");
  const form = await fillForm();
  type("Job number", " fo-1");
  press("Add a job", form);
  expect(await screen.findByText("Job FO-1 is here already.")).toBeVisible();
  press("Open that job", form);
  await waitFor(() => expect(form).not.toBeInTheDocument());
  expect(await row("FO-1")).toHaveAttribute("aria-expanded", "true");
  expect(url()).toContain(`job=${known}`);
});

it("moves a job to another day with one tap, and back with Undo", async () => {
  await job("FO-1", 0);
  show();
  fireEvent.click(await row("FO-1"));
  press("Move the day");
  press(dayText(inDays(2)).full);
  expect(
    await screen.findByText(`FO-1 leaves ${dayText(inDays(2)).full} now.`),
  ).toBeVisible();
  const there = screen.getByRole("region", {
    name: dayText(inDays(2)).full,
  });
  expect(within(there).getByText(/FO-1/)).toBeVisible();
  press("Undo");
  expect(await screen.findByText("FO-1 is as it was.")).toBeVisible();
  expect(
    screen.getByRole("region", { name: dayText(today()).full }),
  ).toHaveTextContent("FO-1");
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

it("cancels a job without pallets, shows it under closed jobs and opens it again", async () => {
  await job("FO-1", 0);
  show();
  fireEvent.click(await row("FO-1"));
  // Nothing is packed, so there is nothing to be done with.
  expect(screen.queryByRole("button", { name: /no more to make/ })).toBeNull();
  press("Cancel the job");
  expect(await screen.findByText("FO-1 is cancelled.")).toBeVisible();
  expect(screen.getByText("No open jobs")).toBeVisible();
  press("Closed jobs");
  fireEvent.click(await row("FO-1"));
  expect(screen.getByText("Cancelled")).toBeVisible();
  press("Open again");
  expect(await screen.findByText("FO-1 is open again.")).toBeVisible();
  expect(
    screen.getByRole("region", { name: dayText(today()).full }),
  ).toHaveTextContent("FO-1");
});

it("closes a job that is packed for less than was ordered", async () => {
  await job("FO-1", 0, { here: 600, palletsHere: 2, lastNo: 2 });
  show();
  fireEvent.click(await row("FO-1"));
  expect(screen.queryByRole("button", { name: "Cancel the job" })).toBeNull();
  press("Done, no more to make");
  expect(
    await screen.findByText("FO-1 is done, 300 fewer than ordered."),
  ).toBeVisible();
  // It stays until its pallets have left.
  expect(await row("FO-1")).toHaveTextContent("600 of 600 packed");
  press("Undo");
  await waitFor(async () =>
    expect(await row("FO-1")).toHaveTextContent("600 of 900 packed"),
  );
});

it("changes a job and says when somebody else changed it first", async () => {
  const jobId = await job("FO-1", 0);
  show();
  fireEvent.click(await row("FO-1"));
  press("Change");
  const form = await screen.findByRole("dialog", { name: "Change the job" });
  expect(screen.getByLabelText("Job number")).toHaveValue("FO-1");
  type("Pieces", "1200");
  await act(() => world.t.run((ctx) => ctx.db.patch(jobId, { updatedAt: 99 })));
  press("Save", form);
  expect(await within(form).findByRole("alert")).toBeVisible();
  press("Close", form);
  fireEvent.click(await screen.findByRole("button", { name: LOSE }));
  await waitFor(() => expect(form).not.toBeInTheDocument());

  await act(refresh);
  press("Change");
  const again = await screen.findByRole("dialog", { name: "Change the job" });
  type("Pieces", "1200");
  press("Save", again);
  expect(await screen.findByText("FO-1 is changed.")).toBeVisible();
  expect(await row("FO-1")).toHaveTextContent("0 of 1,200 packed");
});

it("shows jobs without any button to somebody who may only look", async () => {
  who.rights.clear();
  await job("FO-1", 0);
  show();
  fireEvent.click(await row("FO-1"));
  expect(screen.getByText(/Nothing packed yet/)).toBeVisible();
  for (const name of ["Add a job", "Move the day", "Change", "Cancel the job"])
    expect(screen.queryByRole("button", { name })).toBeNull();
});

it("tells a planner who may not see customers why nothing can be added", async () => {
  who.rights.delete("customers.read");
  show();
  await screen.findByText("No open jobs");
  fireEvent.click(screen.getAllByRole("button", { name: "Add a job" })[0]!);
  const form = await screen.findByRole("dialog");
  expect(
    within(form).getByText("You need the right to see customers to add a job"),
  ).toBeVisible();
  expect(
    within(form).getByRole("button", { name: "Add a job" }),
  ).toBeDisabled();
});

it("opens the job of a link, also when it is closed or gone", async () => {
  const closed = await job("FO-OLD", 0, {
    status: "CLOSED",
    closedAt: Date.now(),
    here: 0,
    left: 900,
    palletsLeft: 3,
  });
  const gone = await job("FO-GONE", 0);
  await world.t.run((ctx) => ctx.db.delete(gone));
  window.history.replaceState({}, "", `/en/storage-map/jobs?job=${closed}`);
  const { unmount } = show();
  expect(await row("FO-OLD")).toHaveAttribute("aria-expanded", "true");
  unmount();
  window.history.replaceState({}, "", `/en/storage-map/jobs?job=${gone}`);
  show();
  expect(
    await screen.findByText("This job is not here any more"),
  ).toBeVisible();
});

it("Back closes the form first, then leaves for where the person came from", async () => {
  await job("FO-1", 0);
  show();
  await row("FO-1");
  press("Add a job");
  await screen.findByRole("dialog");
  await nativeBack();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(url()).toBe(PAGE));

  // Closed with its own button, the form leaves nothing behind for Back.
  press("Add a job");
  press("Close", await screen.findByRole("dialog"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(url()).toBe(PAGE));
  await nativeBack();
  await waitFor(() => expect(url()).toBe(ORIGIN));
});

it("the page's own Back goes to the map from a direct link", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    "/th/storage-map/jobs?job=none",
  );
  show();
  const back = await screen.findByRole("button", { name: "Back" });
  await waitFor(() => expect(back).toBeEnabled());
  fireEvent.click(back);
  await waitFor(() => expect(url()).toBe("/th/storage-map"));
});

it("asks before a half-filled form is lost", async () => {
  await job("FO-1", 0);
  show();
  await row("FO-1");
  press("Add a job");
  await screen.findByRole("dialog");
  type("Job number", "FO-9");
  await nativeBack();
  fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: LOSE })).toBeNull(),
  );
  expect(await screen.findByLabelText("Job number")).toHaveValue("FO-9");
  expect(url()).toContain("/en/storage-map/jobs");
  await nativeBack();
  fireEvent.click(await screen.findByRole("button", { name: LOSE }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(url()).toBe(PAGE));
});

it("stays while a job is being saved, and saves it once", async () => {
  await job("FO-1", 0);
  show();
  await row("FO-1");
  const form = await fillForm();
  type("Job number", "FO-2");
  let letThrough = () => {};
  hold = new Promise((resolve) => {
    letThrough = resolve;
  });
  const save = within(form).getByRole("button", { name: "Add a job" });
  fireEvent.click(save);
  fireEvent.click(save);
  await nativeBack();
  expect(form).toBeInTheDocument();
  expect(within(form).queryByRole("button", { name: "Close" })).toBeNull();
  await act(async () => letThrough());
  expect(await row("FO-2")).toBeVisible();
  await waitFor(() => expect(form).not.toBeInTheDocument());
  const saved = await world.t.run((ctx) =>
    ctx.db.query("stockPackJobs").collect(),
  );
  expect(saved.map(({ number }) => number)).toEqual(["FO-1", "FO-2"]);
});

it("can be used without seeing it", async () => {
  await job("FO-1", -1);
  const { container } = show();
  fireEvent.click(await row("FO-1"));
  press("Move the day");
  expect(await axe(container)).toHaveNoViolations();
  press("Add a job");
  expect(await axe(await screen.findByRole("dialog"))).toHaveNoViolations();
});
