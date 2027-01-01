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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refresh, refused, signIn } from "@tests/fixtures/live-convex";

const who = vi.hoisted(() => ({
  warehouseId: "",
  rights: new Set<string>(),
  /** Rights of the sales roles, which nobody has until they are given. */
  sales: [] as string[],
}));
vi.mock("@/components/shell/search/useGrantedPermissions", () => ({
  useGrantedPermissions: () => who.sales,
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
import { dashboardRows } from "@tests/fixtures/dashboard-world";
import { insertPackJob } from "@tests/fixtures/pack-jobs";
import type { Id } from "../../../convex/_generated/dataModel";
import { addDays } from "../../../convex/model/hr/calendar";
import { JobsScreen } from ".";
import { nativeBack } from "@tests/fixtures/native-back";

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
/** Only who has a right on orders makes a job without a day. */
const PLAN_ORDERS = "sales.order.plan";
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
  await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
    extraGrants: { ORG_ADMIN: [PLAN_ORDERS] },
  });
  who.warehouseId = world.warehouses.alphaA;
  who.rights = new Set(["stock.planWork", "customers.read"]);
  who.sales = [PLAN_ORDERS];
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

it("leads to the old sheets of a number that is still on paper", async () => {
  await world.t.run((ctx) =>
    ctx.db.insert("finishedGoodsJobScans", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      factoryOrder: "FO-9",
      numberKey: "FO-9",
      productBarcodeText: "BOX",
      locationText: "Loose",
      mapped: false,
      source: "MANUAL",
      version: 1,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    } as never),
  );
  who.rights.add("scanRecords.update");
  await job("FO-1", 1);
  show();
  await row("FO-1");
  const form = await fillForm();
  type("Job number", "FO-9");
  press("Add a job", form);
  expect(
    await screen.findByText(
      "Job FO-9 is still on paper sheets. Change those into pallets first.",
    ),
  ).toBeVisible();
  press("Open the sheets", form);
  await waitFor(() => expect(url()).toBe("/en/storage-map/sheets?number=FO-9"));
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
  expect(there.querySelector(".calendar-tear")).not.toBeNull();
  const previous = screen.getByRole("region", { name: dayText(today()).full });
  const undoButton = within(previous).getByRole("button", {
    name: "FO-1 · Undo",
  });
  expect(undoButton).not.toHaveClass("calendar-tear");
  fireEvent.click(undoButton);
  expect(await screen.findByText("FO-1 is as it was.")).toBeVisible();
  expect(
    screen.getByRole("region", { name: dayText(today()).full }),
  ).toHaveTextContent("FO-1");
  expect(
    screen
      .getByRole("region", { name: dayText(today()).full })
      .querySelector(".calendar-tear"),
  ).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

const NO_DAY = "No day yet";
it("keeps jobs without a day in their own place, after all days", async () => {
  await job("FO-LATE", -2);
  await job("FO-NEXT", 1);
  await job("FO-NONE", 0, { deliveryOn: undefined });
  const { container } = show();
  await row("FO-NONE");
  const regions = screen
    .getAllByRole("region")
    .filter(({ textContent }) => /FO-/.test(textContent ?? ""));
  expect(regions).toHaveLength(3);
  expect(regions[2]).toHaveAccessibleName(NO_DAY);
  expect(regions[2]).toHaveTextContent("FO-NONE");
  expect(regions[2]).not.toHaveTextContent("Late");
  // They have a tab of their own, and are not under Late.
  const tabs = screen.getAllByRole("tab");
  expect(tabs.at(-1)).toHaveTextContent(NO_DAY);
  fireEvent.click(tabs.at(-1)!);
  expect(screen.queryByRole("button", { name: /FO-LATE/ })).toBeNull();
  expect(await row("FO-NONE")).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: /^Late/ }));
  expect(screen.queryByRole("button", { name: /FO-NONE/ })).toBeNull();
  expect(await axe(container)).toHaveNoViolations();
});

it("takes the day off a job and gives it one, each with Undo", async () => {
  await job("FO-1", 0);
  show();
  fireEvent.click(await row("FO-1"));
  press("Move the day");
  press(NO_DAY);
  expect(
    await screen.findByText(
      "FO-1 has no day now. It is kept for Siam Print until they need it.",
    ),
  ).toBeVisible();
  expect(screen.getByRole("region", { name: NO_DAY })).toHaveTextContent(
    "FO-1",
  );
  press("Undo");
  expect(await screen.findByText("FO-1 is as it was.")).toBeVisible();
  expect(
    screen.getByRole("region", { name: dayText(today()).full }),
  ).toHaveTextContent("FO-1");

  press("Move the day");
  press(NO_DAY);
  await screen.findByText(/^FO-1 has no day now/);
  press("Choose the day");
  press(dayText(inDays(2)).full);
  expect(
    await screen.findByText(`FO-1 leaves ${dayText(inDays(2)).full}.`),
  ).toBeVisible();
  // Undo puts "no day" back, not some day.
  fireEvent.click(
    within(screen.getByRole("region", { name: NO_DAY })).getByRole("button", {
      name: "FO-1 · Undo",
    }),
  );
  expect(await screen.findByText("FO-1 is as it was.")).toBeVisible();
  const [saved] = await world.t.run((ctx) =>
    ctx.db.query("stockPackJobs").collect(),
  );
  expect(saved).not.toHaveProperty("deliveryOn");
});

it("adds a job for later without a day, and keeps the day that was typed", async () => {
  await job("FO-1", 1);
  show();
  await row("FO-1");
  const form = await fillForm();
  type("Job number", "FO-2");
  const later = within(form).getByRole("radio", {
    name: "Later, when they need it",
  });
  fireEvent.click(later);
  expect(within(form).queryByLabelText("Leaves on")).toBeNull();
  fireEvent.click(within(form).getByRole("radio", { name: "On a day" }));
  expect(within(form).getByLabelText("Leaves on")).toHaveValue(inDays(3));
  fireEvent.click(later);
  press("Add a job", form);
  await waitFor(() => expect(form).not.toBeInTheDocument());
  await row("FO-2");
  expect(screen.getByRole("region", { name: NO_DAY })).toHaveTextContent(
    "FO-2",
  );
});

it("offers no new choice to a planner without a part in orders", async () => {
  who.sales = [];
  await job("FO-1", 0);
  show();
  fireEvent.click(await row("FO-1"));
  press("Move the day");
  expect(
    screen.getByRole("button", { name: dayText(inDays(2)).full }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: NO_DAY })).toBeNull();
  // The day it has already: nothing moves, and the choices close.
  press(dayText(today()).full);
  press("Change");
  const change = await screen.findByRole("dialog", { name: "Change the job" });
  expect(within(change).getByLabelText("Leaves on")).toHaveValue(today());
  expect(within(change).queryByRole("radio")).toBeNull();
  press("Close", change);
  await waitFor(() => expect(change).not.toBeInTheDocument());

  const form = await fillForm();
  expect(within(form).queryByRole("radio")).toBeNull();
  type("Job number", "FO-2");
  press("Add a job", form);
  await waitFor(() => expect(form).not.toBeInTheDocument());
  expect(await row("FO-2")).toBeVisible();
});

it("shows a job without a day to such a planner, who may give it one", async () => {
  who.sales = [];
  await job("FO-1", 0, { deliveryOn: undefined });
  await job("FO-2", 0, { deliveryOn: undefined });
  show();
  // From its row: it says that there is no day, and takes one.
  fireEvent.click(await row("FO-1"));
  press("Choose the day");
  expect(screen.getByRole("button", { name: NO_DAY })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  press(dayText(inDays(2)).full);
  expect(
    await screen.findByText(`FO-1 leaves ${dayText(inDays(2)).full}.`),
  ).toBeVisible();

  // From its form, which says "later" until a day is typed.
  fireEvent.click(await row("FO-2"));
  press("Change");
  const form = await screen.findByRole("dialog", { name: "Change the job" });
  expect(
    within(form).getByRole("radio", { name: "Later, when they need it" }),
  ).toBeChecked();
  fireEvent.click(within(form).getByRole("radio", { name: "On a day" }));
  type("Leaves on", inDays(3));
  press("Save", form);
  expect(await screen.findByText("FO-2 is changed.")).toBeVisible();
  const saved = await world.t.run((ctx) =>
    ctx.db.query("stockPackJobs").collect(),
  );
  expect(saved.map((row) => row.deliveryOn).sort()).toEqual([
    inDays(2),
    inDays(3),
  ]);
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

describe("The customer of jobs that share a pallet", () => {
  let buildingId: Id<"storageBuildings">;
  let siam: Id<"customers">;
  beforeEach(async () => {
    productId = undefined;
    [buildingId, siam] = await world.t.run(async (ctx) => {
      const { building, customer } = dashboardRows(ctx, world);
      await customer("C-2", "Moon Foods");
      return [
        (await building("A")).buildingId,
        await customer("C-1", "Siam Print"),
      ] as const;
    });
  });
  /** All of one product. */
  let productId: Id<"finishedGoodsProducts"> | undefined;
  const newJob = async (number: string, customerId = siam) => {
    const jobId = await job(number, 0, {
      customerId,
      ...(productId ? { productId } : {}),
    });
    ({ productId } = (await world.t.run((ctx) => ctx.db.get(jobId)))!);
    return jobId;
  };
  /** Packs one pallet with 100 pieces of each. */
  const onOnePallet = async (...jobIds: Id<"stockPackJobs">[]) => {
    const [first, ...also] = jobIds.map((jobId) => ({ jobId, pieces: 100 }));
    const answer: unknown = await world.t
      .withIdentity({ subject: "user_fixture_a", org_id: ORG_A })
      .mutation(makeFunctionReference<"mutation">("stock/packing:full"), {
        ...{ warehouseId: who.warehouseId, requestId: jobIds.join() },
        ...{ buildingId, ...first, also },
      });
    expect(answer).toMatchObject({ value: { written: true } });
  };
  const customers = (jobIds: Id<"stockPackJobs">[]) =>
    world.t.run((ctx) =>
      Promise.all(
        jobIds.map(async (jobId) => {
          const { customerId } = (await ctx.db.get(jobId))!;
          return (await ctx.db.get(customerId))!.name;
        }),
      ),
    );
  /** Opens a job, chooses Moon Foods and saves. */
  async function toMoon(number: string) {
    fireEvent.click(await row(number));
    press("Change");
    const form = await screen.findByRole("dialog", { name: "Change the job" });
    const customer = within(form).getByRole("combobox");
    await waitFor(() => expect(customer).toBeEnabled());
    fireEvent.click(customer);
    fireEvent.click(await screen.findByRole("option", { name: /Moon Foods/ }));
    press("Save", form);
    return form;
  }

  it("changes for both with one tap, and goes back with one Undo", async () => {
    const both = [await newJob("FO-A"), await newJob("FO-B")];
    await onOnePallet(...both);
    show();
    const form = await toMoon("FO-A");
    expect(await within(form).findByRole("alert")).toHaveTextContent(
      "FO-B is on the same pallet. Change both?",
    );
    // Nothing is changed before somebody says yes.
    expect(await customers(both)).toEqual(["Siam Print", "Siam Print"]);
    press("Change both", form);
    expect(
      await screen.findByText("FO-A, FO-B have the new customer."),
    ).toBeVisible();
    expect(form).not.toBeInTheDocument();
    expect(await customers(both)).toEqual(["Moon Foods", "Moon Foods"]);
    press("Undo");
    expect(await screen.findByText("FO-A is as it was.")).toBeVisible();
    expect(await customers(both)).toEqual(["Siam Print", "Siam Print"]);
  });

  it("asks again once somebody chooses another customer, and says how many", async () => {
    const all = [
      await newJob("FO-A"),
      await newJob("FO-B"),
      await newJob("FO-C"),
    ];
    await onOnePallet(...all);
    show();
    const form = await toMoon("FO-A");
    expect(await within(form).findByRole("alert")).toHaveTextContent(
      "FO-B, FO-C are on the same pallets. Change all 3?",
    );
    expect(
      within(form).getByRole("button", { name: "Change all 3" }),
    ).toBeEnabled();
    fireEvent.click(within(form).getByRole("combobox"));
    fireEvent.click(await screen.findByRole("option", { name: /Siam Print/ }));
    expect(within(form).queryByRole("alert")).toBeNull();
    expect(
      within(form).queryByRole("button", { name: /Change all/ }),
    ).toBeNull();
    press("Save", form);
    await waitFor(() => expect(form).not.toBeInTheDocument());
    expect(await customers(all)).toEqual(Array(3).fill("Siam Print"));
  });

  it("does not go back when another job came onto the pallet since", async () => {
    const both = [await newJob("FO-A"), await newJob("FO-B")];
    await onOnePallet(...both);
    show();
    await toMoon("FO-A");
    fireEvent.click(await screen.findByRole("button", { name: "Change both" }));
    expect(
      await screen.findByText("FO-A, FO-B have the new customer."),
    ).toBeVisible();
    const { customerId } = (await world.t.run((ctx) => ctx.db.get(both[0]!)))!;
    const late = await newJob("FO-C", customerId);
    await onOnePallet(both[1]!, late);
    press("Undo");
    expect(
      await screen.findByText(
        "Pallets are shared with FO-B, FO-C now. Change the customer in the job.",
      ),
    ).toBeVisible();
    expect(await customers([...both, late])).toEqual(
      Array(3).fill("Moon Foods"),
    );
  });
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

it("has the gear of the settings only for who may change spots", async () => {
  const gear = () => screen.queryByRole("link", { name: "Settings" });
  const first = show();
  await screen.findByText("No open jobs");
  expect(gear()).toBeNull();
  first.unmount();
  who.rights.add("stock.changePlaces");
  show();
  await screen.findByText("No open jobs");
  expect(gear()).toHaveAttribute("href", "/storage-map/settings");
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

it("lets that planner change a job, all but its customer", async () => {
  who.rights.delete("customers.read");
  await job("FO-1", 0);
  show();
  fireEvent.click(await row("FO-1"));
  press("Change");
  const form = await screen.findByRole("dialog", { name: "Change the job" });
  expect(within(form).getByText("Siam Print")).toBeVisible();
  expect(within(form).queryByRole("combobox")).toBeNull();
  expect(within(form).queryByText(/right to see customers/)).toBeNull();
  type("Job number", "FO-1B");
  type("Pieces", "1200");
  press("Save", form);
  expect(await screen.findByText("FO-1B is changed.")).toBeVisible();
  expect(await row("FO-1B")).toHaveTextContent("0 of 1,200 packed");
});

it("shows why a product is refused, and offers only those in use", async () => {
  const known = await job("FO-1", 0);
  const { productId, customerId } = (await world.t.run((ctx) =>
    ctx.db.get(known),
  ))!;
  const old = await job("FO-OLD", 0, { status: "CLOSED", customerId });
  const set = (id: NonNullable<typeof productId>, change: object) =>
    world.t.run((ctx) => ctx.db.patch(id, change));
  const other = (await world.t.run((ctx) => ctx.db.get(old)))!.productId!;
  await set(other, { name: "Print box, old", status: "ARCHIVED" });
  show();
  await row("FO-1");
  const form = await fillForm();
  type("Job number", "FO-2");
  // The product goes out of use while the form is open.
  await set(productId!, { status: "DRAFT" });
  press("Add a job", form);
  const why = "This product is not in use in this warehouse.";
  expect(await within(form).findByText(why)).toBeVisible();
  await act(refresh);
  fireEvent.click(within(form).getByRole("button", { name: "Change" }));
  expect(await within(form).findByText("No product matches")).toBeVisible();
  expect(within(form).queryByRole("button", { name: /Print box/ })).toBeNull();
});

it("shows that a job was packed while somebody chose another product", async () => {
  const jobId = await job("FO-1", 0);
  const other = await insertPackJob(world, "FO-OTHER", { status: "CLOSED" });
  await world.t.run(async (ctx) => {
    const { productId } = (await ctx.db.get(other))!;
    await ctx.db.patch(productId!, { name: "Label roll" });
  });
  show();
  fireEvent.click(await row("FO-1"));
  press("Change");
  const form = await screen.findByRole("dialog", { name: "Change the job" });
  fireEvent.click(await within(form).findByRole("button", { name: "Change" }));
  fireEvent.click(
    await within(form).findByRole("button", { name: /Label roll/ }),
  );
  await world.t.run((ctx) => ctx.db.patch(jobId, { lastNo: 1 }));
  press("Save", form);
  expect(
    await within(form).findByText(
      "Pallets of FO-1 are packed already, so its number and product cannot change.",
    ),
  ).toBeVisible();
});

it("changes a job with pallets: what is packed stays, and the old day is on its stickers", async () => {
  await job("FO-1", 0, {
    ordered: 1500,
    left: 300,
    palletsLeft: 1,
    here: 600,
    palletsHere: 2,
    lastNo: 3,
  });
  show();
  fireEvent.click(await row("FO-1"));
  press("Change");
  const form = await screen.findByRole("dialog", { name: "Change the job" });
  const blocks = (name: string) => within(form).getByRole("img", { name });
  expect(blocks("1 left, 2 here, and 2 to make")).toBeVisible();
  // Its pallets say the number and the product.
  expect(within(form).getByText("FO-1")).toBeVisible();
  expect(within(form).getByText("Print box")).toBeVisible();
  expect(within(form).queryByLabelText("Job number")).toBeNull();
  expect(within(form).queryByRole("button", { name: "Change" })).toBeNull();
  type("Pieces", "1800");
  expect(blocks("1 left, 2 here, and 3 to make")).toBeVisible();
  type("Leaves on", inDays(2));
  press("Save", form);
  expect(
    await screen.findByText("FO-1 is changed. 2 stickers show the old day."),
  ).toBeVisible();
  // Without another day there is nothing to say about stickers.
  press("Change");
  const again = await screen.findByRole("dialog", { name: "Change the job" });
  type("Pieces", "1500");
  press("Save", again);
  expect(await screen.findByText("FO-1 is changed.")).toBeVisible();
});

it("does not undo what somebody else did since, and offers Undo again for the next change", async () => {
  const jobId = await job("FO-1", 0);
  await job("FO-2", 0);
  show();
  const move = async (number: string) => {
    fireEvent.click(await row(number));
    press("Move the day");
    press(dayText(inDays(2)).full);
    const said = `${number} leaves ${dayText(inDays(2)).full} now.`;
    expect(await screen.findByText(said)).toBeVisible();
  };
  await move("FO-1");
  // Somebody else cancels it, and this page has heard of it.
  await world.t.run(async (ctx) => {
    const { updatedAt } = (await ctx.db.get(jobId))!;
    await ctx.db.patch(jobId, {
      status: "CLOSED",
      closedBecause: "CANCELLED",
      closedAt: Date.now(),
      numberKey: undefined,
      updatedAt: updatedAt + 1,
    });
  });
  await act(refresh);
  press("Undo");
  const refusal = "Somebody changed FO-1 just now. Look at it again.";
  expect(await screen.findByText(refusal)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  expect(await world.t.run((ctx) => ctx.db.get(jobId))).toMatchObject({
    status: "CLOSED",
    deliveryOn: inDays(2),
  });

  await move("FO-2");
  expect(screen.queryByText(refusal)).toBeNull();
  press("Undo");
  expect(await screen.findByText("FO-2 is as it was.")).toBeVisible();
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

it("has no Back of its own from a direct link, like every place of the menu", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    "/th/storage-map/jobs?job=none",
  );
  show();
  await screen.findByRole("heading", { name: "Pallet jobs" });
  expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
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

it("changes a job that still waits for its product, and leaves it waiting", async () => {
  const jobId = await job("FO-WAIT", 2);
  await world.t.run((ctx) =>
    ctx.db.patch(jobId, { productId: undefined, productText: "Divider 6x4" }),
  );
  show();
  fireEvent.click(await row("FO-WAIT"));
  press("Change");
  await screen.findByRole("dialog");
  type("Pieces", "1200");
  press("Save");
  await waitFor(async () =>
    expect(await world.t.run((ctx) => ctx.db.get(jobId))).toMatchObject({
      ordered: 1200,
    }),
  );
  expect(await world.t.run((ctx) => ctx.db.get(jobId))).not.toHaveProperty(
    "productId",
  );
});
