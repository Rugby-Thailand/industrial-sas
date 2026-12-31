/** The customer page and list at work: what is due, what to do, who to call. */
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import {
  nativeBack,
  publishQueries,
  router,
  server,
} from "@tests/fixtures/inventory-ui";
import { chooseOption } from "@tests/fixtures/select-control";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName, type FunctionReference } from "convex/server";
import { axe } from "jest-axe";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { api } from "../../../convex/_generated/api";
import { CustomerCatalogue } from "./CustomerList";
import { CustomerWorkspace } from "./CustomerWorkspace";

vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).effectiveGrantsModule(
    original,
    () => [...server.permissions],
  ),
);
const URL_CHANGED = "test-url-navigation";
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(
        (listener) => {
          window.addEventListener("popstate", listener);
          window.addEventListener(URL_CHANGED, listener);
          return () => {
            window.removeEventListener("popstate", listener);
            window.removeEventListener(URL_CHANGED, listener);
          };
        },
        () => window.location.search,
        () => "",
      ),
    ),
}));

const LIST = "/en/master-data/customers?origin=kept#list";
const PAGE = "/en/master-data/customers/customer-a?tab=1#top";
const { customers } = api;
const customer = {
  customerId: "customer-a",
  code: "C-0007",
  name: "Siam Steel",
  status: "ACTIVE",
  version: 1,
  createdAt: 1,
  updatedAt: 1,
};
const answer = (
  query: FunctionReference<"query">,
  value: unknown | ((args: Record<string, unknown>) => unknown),
) => {
  server.answers[getFunctionName(query)] =
    typeof value === "function"
      ? (value as (args: Record<string, unknown>) => unknown)
      : () => value;
};
const bounded = (count: number) => ({ count, complete: true });
const stock = {
  due: { late: 2, today: 1, soon: 3, later: 4, undated: 1 },
  soonDays: 7,
  jobs: 11,
  jobsOnPallets: 0,
  ages: [{ minDays: 0, maxDays: 30, jobs: 11 }],
  oldest: { factoryOrder: "FO-9", days: 21 },
  ready: [{ warehouseId: "warehouse-a", name: "QA Warehouse", jobs: 3 }],
  palletJobs: { count: 0, cut: null, first: [] },
};
const site = {
  siteId: "site-1",
  label: "Rayong plant",
  line: "88 Moo 4",
  province: "Rayong",
  isDefault: true,
  version: 4,
};
const requirements = {
  palletType: "PLASTIC",
  partialDeliveryAllowed: false,
  rules: [
    { text: "Gate 3 only", appliesTo: "ALWAYS", setBy: "Mali", setAt: 1 },
  ],
  version: 2,
  updatedAt: 1,
  updatedBy: "Mali",
};

const workspace = {
  access: {
    canManage: true,
    canViewWarehouseData: true,
    canReview: false,
    canScan: false,
  },
  timezone: "Asia/Bangkok",
  warehouses: [
    { warehouseId: "warehouse-a", name: "QA Warehouse", code: "QA" },
  ],
  scopeAvailable: true,
  warehousesComplete: true,
  rollup: {
    linkedJobs: bounded(0),
    linkedProducts: bounded(0),
    storedPallets: bounded(0),
    unmappedJobs: bounded(0),
  },
  latestJobs: [],
};

let stop: () => void;
beforeEach(() => {
  server.permissions = [
    "masterData.customer.read",
    "masterData.customer.manage",
    "masterData.storageLayout.read",
    "finishedGoods.scanRecords.read",
    "finishedGoods.scanRecords.update",
  ];
  window.history.replaceState({ appNavigationIndex: 0 }, "", LIST);
  stop = trackAppHistory();
  const go = (mode: "pushState" | "replaceState") => (href: string) => {
    window.history[mode]({}, "", `/en${href}`);
    window.dispatchEvent(new Event(URL_CHANGED));
  };
  router.push.mockImplementation(go("pushState"));
  router.replace.mockImplementation(go("replaceState"));
  answer(customers.catalogue.getCustomer, customer);
  answer(customers.workspace.getCustomerWorkspace, workspace);
  answer(customers.requirements.getCustomerRequirements, null);
  answer(customers.places.getCustomerPlaces, {
    timezone: "Asia/Bangkok",
    sites: [],
    contacts: [],
  });
  answer(customers.records.listCustomerComplaints, []);
  answer(customers.records.listCustomerContainers, []);
  answer(customers.documents.listCustomerDocuments, []);
  answer(customers.due.getCustomerWork, {
    complete: true,
    stock: null,
    shipped: null,
  });
  answer(customers.activity.getCustomerActivity, []);
});
afterEach(() => stop());

const href = () =>
  window.location.pathname + window.location.search + window.location.hash;
const show = (ui: React.ReactElement) =>
  renderWithIntl(<NavigationGuardProvider>{ui}</NavigationGuardProvider>, {
    locale: "en",
    workspace: false,
  });
function openPage() {
  window.history.pushState({}, "", PAGE);
  return show(<CustomerWorkspace customerId="customer-a" />);
}
const card = (name: string) => screen.getByRole("region", { name });

describe("customer page", () => {
  it("a new customer with only an address and a note shows no empty cards", async () => {
    answer(customers.catalogue.getCustomer, {
      ...customer,
      notes: "Call before 9:00",
    });
    answer(customers.places.getCustomerPlaces, {
      timezone: "Asia/Bangkok",
      sites: [{ ...site, siteId: undefined, version: 0 }],
      contacts: [],
    });
    openPage();
    expect(card("Rayong plant")).toHaveTextContent("Call before 9:00");
    for (const name of [
      "Due",
      "Shipping requirements",
      "Shipped on time",
      "Complaints",
      "Returnable containers",
    ])
      expect(screen.queryByRole("region", { name })).toBeNull();
    // The way to add them is still there.
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(
      screen.getByRole("menuitem", { name: "Shipping requirements" }),
    ).toBeVisible();
  });

  it("warns about requirements under the name on every tab and shows what is due", async () => {
    answer(customers.requirements.getCustomerRequirements, requirements);
    answer(customers.due.getCustomerWork, {
      complete: true,
      stock,
      shipped: {
        since: "2026-12-01",
        jobs: 9,
        onTime: 7,
        late: 1,
        undated: 1,
        averageDaysLate: 2,
        share: null,
      },
    });
    const { container } = openPage();
    const rules = card("Shipping requirements");
    expect(rules).toHaveTextContent("Gate 3 only");
    expect(rules).toHaveTextContent("Changed by Mali");
    const due = card("Due");
    expect(due).toHaveTextContent("Late2");
    expect(
      within(due).getByRole("link", { name: "Choose jobs to ship (3)" }),
    ).toHaveAttribute(
      "href",
      expect.stringMatching(
        /^\/finished-goods\/scan\/records\?scans=.*customer-a.*dueBy.*warehouseId=warehouse-a$/,
      ),
    );
    // Too few days of history for a percentage: counts only.
    expect(card("Shipped on time")).toHaveTextContent("7 of 8 jobs");
    expect(card("Shipped on time")).not.toHaveTextContent("%");
    expect(await axe(container)).toHaveNoViolations();

    await userEvent.click(screen.getByRole("button", { name: "Documents" }));
    expect(screen.getByText("No documents yet")).toBeVisible();
    const alert = screen
      .getAllByRole("status")
      .find((element) => element.textContent?.includes("Gate 3 only"));
    expect(alert).toBeVisible();
    await nativeBack();
    expect(href()).toBe(PAGE);
    expect(card("Due")).toBeVisible();
  });

  it("shows a customer with only pallet jobs what is due, and opens a job where it is", async () => {
    const pallets = { left: 3, due: 2, all: 5 };
    const job = (number: string, deliveryOn: string, extra: object = {}) => ({
      jobId: `job-${number}`,
      warehouseId: "warehouse-a",
      number,
      deliveryOn,
      pallets,
      ...extra,
    });
    answer(customers.due.getCustomerWork, {
      complete: true,
      stock: {
        ...stock,
        due: { late: 1, today: 0, soon: 1, later: 5, undated: 0 },
        jobs: 0,
        ages: [],
        oldest: null,
        ready: [],
        palletJobs: {
          count: 7,
          cut: null,
          first: [
            job("PJ-1", "2020-01-02"),
            job("PJ-2", "2099-01-02", {
              pallets: { left: 0, due: 1, all: 1 },
            }),
          ],
        },
      },
      shipped: {
        since: "2026-12-01",
        jobs: 1,
        onTime: 1,
        late: 0,
        undated: 0,
        averageDaysLate: 0,
        share: null,
      },
    });
    const { container } = openPage();
    const due = card("Due");
    expect(due).toHaveTextContent("Late1");
    const [late, later] = within(due).getAllByRole("link");
    expect(late).toHaveAttribute(
      "href",
      "/storage-map/jobs?warehouseId=warehouse-a&job=job-PJ-1",
    );
    expect(late).toHaveTextContent("2 still due · 3 of 5 pallets left");
    expect(late).toHaveTextContent("Late");
    expect(later).toHaveTextContent("1 pallet still due");
    expect(later).not.toHaveTextContent("Late");
    expect(due).toHaveTextContent("5 more pallet jobs");
    expect(card("Shipped on time")).not.toHaveTextContent(/ticket/i);
    expect(await axe(container)).toHaveNoViolations();
    await userEvent.click(within(due).getByRole("button", { name: /Due/ }));
    expect(
      screen.getByText(
        "A pallet job is due from the day it is added until all of it has left.",
      ),
    ).toBeVisible();
  });

  it("counts what is in stock on tickets and on pallets, and opens the list of tickets only where there is one", async () => {
    const withStock = (linkedJobs: number, jobsOnPallets: number) => {
      const jobs = linkedJobs + jobsOnPallets;
      answer(customers.workspace.getCustomerWorkspace, {
        ...workspace,
        rollup: { ...workspace.rollup, linkedJobs: bounded(linkedJobs) },
      });
      answer(customers.due.getCustomerWork, {
        complete: true,
        stock: {
          ...stock,
          jobs,
          jobsOnPallets,
          ages: [{ minDays: 0, maxDays: null, jobs }],
          oldest: { factoryOrder: "PJ-1", days: 12 },
        },
        shipped: null,
      });
    };
    withStock(0, 4);
    const page = openPage();
    // Without a ticket the card is there for the jobs on pallets.
    const inStock = card("In stock");
    expect(within(inStock).getByText("Jobs in stock")).toBeVisible();
    expect(inStock).toHaveTextContent("Jobs in stock4");
    expect(inStock).toHaveTextContent("Oldest: PJ-1, here 12 days");
    expect(
      within(inStock).queryByRole("button", { name: /Jobs in stock/ }),
    ).toBeNull();
    page.unmount();

    withStock(3, 4);
    openPage();
    expect(card("In stock")).toHaveTextContent("Jobs in stock7");
    await userEvent.click(
      within(card("In stock")).getByRole("button", { name: /Jobs in stock/ }),
    );
    expect(href()).toContain("section=jobs");
  });

  it("works with a server from before this, which counts only tickets", async () => {
    const { jobsOnPallets: _new, ...before } = stock;
    answer(customers.workspace.getCustomerWorkspace, {
      ...workspace,
      rollup: { ...workspace.rollup, linkedJobs: bounded(3) },
    });
    answer(customers.due.getCustomerWork, {
      complete: true,
      stock: before,
      shipped: null,
      palletJobs: true,
    });
    openPage();
    expect(card("In stock")).toHaveTextContent("Jobs in stock3");
  });

  it.each([
    // Late, due in 7 days, later, and sheets without a date: all counted.
    ["late", ["2+", "4+ 1+ today", "4+", "1"]],
    ["soon", ["2", "4+ 1+ today", "4+", "1"]],
    ["later", ["2", "4 1 today", "4+", "1"]],
  ])(
    "puts a + on what is at least that many when the read stopped at %s",
    (cut, figures) => {
      answer(customers.due.getCustomerWork, {
        complete: true,
        stock: {
          ...stock,
          palletJobs: {
            count: 500,
            cut,
            first: [
              {
                jobId: "job-1",
                warehouseId: "warehouse-a",
                number: "PJ-1",
                deliveryOn: "2020-01-02",
                pallets: { left: 0, due: 1, all: 1 },
              },
            ],
          },
        },
        shipped: null,
      });
      openPage();
      const due = card("Due");
      expect(
        within(due)
          .getAllByRole("definition")
          .map((figure) => figure.textContent),
      ).toEqual(figures);
      expect(due).toHaveTextContent("More pallet jobs than one read can count");
    },
  );

  it("shows what is kept for them without a day, also when nothing is due", () => {
    answer(customers.due.getCustomerWork, {
      complete: true,
      stock: {
        ...stock,
        due: { late: 0, today: 0, soon: 0, later: 0, undated: 0 },
        ready: [],
        kept: {
          ...{ count: 6, more: false, pallets: 3 },
          first: [
            {
              ...{ jobId: "job-1", warehouseId: "warehouse-a" },
              ...{ number: "PJ-1", here: 3 },
              since: Date.parse("2026-12-20T03:00:00Z"),
              pallets: { left: 0, due: 5, all: 5 },
            },
          ],
        },
      },
      shipped: null,
    });
    openPage();
    expect(screen.queryByTestId("customer-due")).toBeNull();
    const kept = card("Kept for them");
    expect(kept).toHaveTextContent("3 pallets are here");
    const link = within(kept).getByRole("link");
    expect(link).toHaveAttribute(
      "href",
      "/storage-map/jobs?warehouseId=warehouse-a&job=job-1",
    );
    expect(link).toHaveTextContent("3 pallets here · since Dec 20");
    expect(kept).toHaveTextContent("5 more pallet jobs");
  });

  it("works with a server from before jobs on pallets, which leaves the new fields out", () => {
    const { palletJobs: _palletJobs, ...before } = stock;
    answer(customers.due.getCustomerWork, {
      complete: true,
      stock: before,
      shipped: {
        since: "2026-12-01",
        jobs: 1,
        onTime: 1,
        late: 0,
        undated: 0,
        averageDaysLate: 0,
        share: null,
      },
    });
    openPage();
    expect(card("Due")).toHaveTextContent("Late2");
    expect(card("Due")).not.toHaveTextContent(/pallet job|\+/i);
    expect(card("Shipped on time")).not.toHaveTextContent(/pallet job/i);
  });

  it("has no Due card when nothing is due, and speaks of pallet jobs only where there is one", () => {
    answer(customers.due.getCustomerWork, {
      complete: true,
      stock: {
        ...stock,
        due: { late: 0, today: 0, soon: 0, later: 0, undated: 0 },
        jobs: 0,
      },
      shipped: {
        since: "2026-12-01",
        jobs: 1,
        onTime: 1,
        late: 0,
        undated: 0,
        averageDaysLate: 0,
        share: null,
      },
    });
    openPage();
    expect(screen.queryByRole("region", { name: "Due" })).toBeNull();
    expect(card("Shipped on time")).not.toHaveTextContent(/pallet job/i);
  });

  it("puts an open complaint among what needs attention", async () => {
    answer(customers.records.listCustomerComplaints, [
      {
        complaintId: "complaint-1",
        status: "OPEN",
        receivedOn: "2026-06-01",
        words: "Wrong label on two boxes",
        jobs: ["FO-9"],
        products: [],
        version: 1,
        updatedAt: 1,
        updatedBy: null,
      },
    ]);
    openPage();
    await userEvent.click(
      screen.getByRole("button", { name: /Wrong label on two boxes/ }),
    );
    expect(await screen.findByRole("dialog")).toHaveTextContent("Containment");
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(href()).toBe(PAGE);
  });

  it("asks before Back drops a changed site, and a saved one leaves no extra Back step", async () => {
    answer(customers.places.getCustomerPlaces, {
      timezone: "Asia/Bangkok",
      sites: [site],
      contacts: [],
    });
    const save = vi.fn(async (_args: unknown) => ({
      ok: true,
      value: { ok: true, documentId: "site-1", replayed: false },
    }));
    registerTestMutation(customers.places.saveCustomerSite, save);
    window.history.pushState({}, "", PAGE.replace("tab=1", "section=details"));
    const details = href();
    show(<CustomerWorkspace customerId="customer-a" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit Rayong plant" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit site" });
    const rules = within(sheet).getByRole("textbox", { name: "Site rules" });
    await user.type(rules, "Safety shoes");
    await nativeBack();
    const keep = await screen.findByRole("button", { name: "Keep editing" });
    await user.click(keep);
    expect(rules).toHaveValue("Safety shoes");

    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        customerId: "customer-a",
        siteId: "site-1",
        expectedVersion: 4,
        siteRules: "Safety shoes",
        province: "Rayong",
      }),
    );
    await waitFor(() => expect(href()).toBe(details));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(LIST));
  });

  it("Back closes Edit with AI before leaving the customer", async () => {
    answer(customers.requirements.getCustomerRequirements, requirements);
    openPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit with AI" }));
    expect(
      await screen.findByRole("dialog", { name: "Edit requirements with AI" }),
    ).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(href()).toBe(PAGE);
    await nativeBack();
    await waitFor(() => expect(href()).toBe(LIST));
  });

  it("gives a reader the facts without any way to change them", () => {
    server.permissions = [
      "masterData.customer.read",
      "masterData.storageLayout.read",
    ];
    answer(customers.requirements.getCustomerRequirements, requirements);
    openPage();
    expect(card("Shipping requirements")).toHaveTextContent("Gate 3 only");
    for (const name of ["Add", "Edit with AI", "Edit"])
      expect(screen.queryByRole("button", { name })).toBeNull();
  });
});

describe("records under a customer", () => {
  const saved = { ok: true, value: { ok: true, documentId: "record-1" } };
  const refused = (code: string) => ({
    ok: true,
    value: { ok: false, code },
  });
  const contact = {
    contactId: "contact-1",
    name: "Somchai",
    role: "PURCHASING",
    isPrimary: true,
    version: 3,
  };
  const container = {
    containerId: "container-1",
    name: "Steel rack",
    owner: "CUSTOMER",
    balance: 0,
    moves: [],
    version: 5,
  };
  const manual = {
    documentId: "document-1",
    kind: "PACKAGING_STANDARD",
    title: "Packing manual",
    revision: "Rev 5",
    mimeType: "application/pdf",
    size: 10,
    superseded: false,
    version: 1,
    createdAt: 1,
    createdBy: "Mali",
  };
  /** An answer that arrives when the test says so. */
  function held<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => (resolve = done));
    return {
      promise,
      answer: (value: T) =>
        act(async () => {
          resolve(value);
          await promise;
        }),
    };
  }
  const places = (extra: object = {}) =>
    answer(customers.places.getCustomerPlaces, {
      timezone: "Asia/Bangkok",
      sites: [site],
      contacts: [contact],
      ...extra,
    });
  const live = (change: () => void) =>
    act(() => {
      change();
      publishQueries();
    });
  function openSection(section: string) {
    window.history.pushState(
      {},
      "",
      PAGE.replace("tab=1", `section=${section}`),
    );
    const view = show(<CustomerWorkspace customerId="customer-a" />);
    return { view, user: userEvent.setup(), page: href() };
  }
  const press = (name: string | RegExp, inside?: HTMLElement) =>
    (inside ? within(inside) : screen).getByRole("button", { name });
  const forward = () =>
    act(async () => {
      window.history.forward();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  const closed = () =>
    waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  it("can't be left by Back or Close while a save is on its way", async () => {
    places();
    const save = held<unknown>();
    registerTestMutation(customers.places.saveCustomerSite, () => save.promise);
    const { user, page } = openSection("details");
    await user.click(press("Edit Rayong plant"));
    const sheet = await screen.findByRole("dialog", { name: "Edit site" });
    await user.type(
      within(sheet).getByRole("textbox", { name: "Site rules" }),
      "Gate pass",
    );
    expect(press("Close", sheet)).toBeVisible();
    await user.click(press("Save", sheet));
    expect(within(sheet).queryByRole("button", { name: "Close" })).toBeNull();
    await nativeBack();
    expect(sheet).toBeVisible();
    const keep = screen.queryByRole("button", { name: "Keep editing" });
    if (keep) await user.click(keep);
    await save.answer(saved);
    await closed();
    await waitFor(() => expect(href()).toBe(page));
  });

  it("removes with the version that was shown, and Forward doesn't bring the record back", async () => {
    places();
    const remove = vi.fn(async (_args: unknown) => {
      places({ sites: [] });
      return saved;
    });
    registerTestMutation(customers.places.removeCustomerSite, remove);
    const { user, page } = openSection("details");
    await user.click(press("Edit Rayong plant"));
    await user.click(press("Remove site"));
    const question = await screen.findByRole("dialog", {
      name: "Remove Rayong plant?",
    });
    // Someone else saves the site while the question is open.
    live(() => places({ sites: [{ ...site, version: 9 }] }));
    await user.click(press("Remove site", question));
    await closed();
    expect(remove).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ siteId: "site-1", expectedVersion: 4 }),
    );
    await waitFor(() => expect(href()).toBe(page));
    live(() => places({ sites: [] }));
    await forward();
    await forward();
    await closed();
  });

  it("offers the latest version after a conflict only once it is there", async () => {
    places();
    registerTestMutation(customers.places.saveCustomerContact, async () =>
      refused("VERSION_CONFLICT"),
    );
    const { user } = openSection("details");
    await user.click(press("Edit Somchai"));
    const sheet = await screen.findByRole("dialog", { name: "Edit contact" });
    const phone = within(sheet).getByRole("textbox", { name: "Phone" });
    await user.type(phone, "081");
    await user.click(press("Save", sheet));
    const load = await within(sheet).findByRole("button", {
      name: "Discard my edits and load the latest",
    });
    expect(load).toBeDisabled();
    live(() =>
      places({ contacts: [{ ...contact, phone: "02-111", version: 4 }] }),
    );
    expect(phone).toHaveValue("081");
    expect(load).toBeEnabled();
    await user.click(load);
    expect(phone).toHaveValue("02-111");
    expect(within(sheet).queryByRole("alert")).toBeNull();
    // Nothing typed, but outdated again: the newer one is offered as it is.
    live(() =>
      places({ contacts: [{ ...contact, phone: "02-222", version: 5 }] }),
    );
    await user.click(press("Show the latest", sheet));
    expect(phone).toHaveValue("02-222");
  });

  it("explains why a container that is still out can't be removed", async () => {
    answer(customers.records.listCustomerContainers, [
      { ...container, balance: 4 },
    ]);
    const { user } = openSection("details");
    await user.click(press("Edit Steel rack"));
    const sheet = await screen.findByRole("dialog", { name: "Edit container" });
    expect(
      within(sheet).queryByRole("button", { name: "Remove container" }),
    ).toBeNull();
    expect(sheet).toHaveTextContent("There is still a balance.");
    live(() =>
      answer(customers.records.listCustomerContainers, [
        { ...container, version: 6 },
      ]),
    );
    expect(press("Remove container", sheet)).toBeEnabled();
  });

  it("refuses receiving hours that end before they start and too long a notice", async () => {
    places();
    const { user } = openSection("details");
    await user.click(press("Edit Rayong plant"));
    const sheet = await screen.findByRole("dialog", { name: "Edit site" });
    await user.click(press("Add hours", sheet));
    expect(press("Save", sheet)).toBeEnabled();
    const to = within(sheet).getByLabelText("To");
    await user.clear(to);
    await user.type(to, "07:00");
    expect(press("Save", sheet)).toBeDisabled();
    expect(sheet).toHaveTextContent("an end time after the start");
    await user.clear(to);
    await user.type(to, "09:00");
    expect(press("Save", sheet)).toBeEnabled();
    const ahead = within(sheet).getByRole("textbox", {
      name: "Book ahead (hours)",
    });
    await user.type(ahead, "337");
    expect(press("Save", sheet)).toBeDisabled();
  });

  it("shows that a contact's site was removed instead of dropping it", async () => {
    places({ contacts: [{ ...contact, siteId: "site-gone" }] });
    const { user } = openSection("details");
    await user.click(press("Edit Somchai"));
    const sheet = await screen.findByRole("dialog", { name: "Edit contact" });
    expect(sheet).toHaveTextContent("This site was removed. Choose again.");
    await user.type(
      within(sheet).getByRole("textbox", { name: "Phone" }),
      "081",
    );
    expect(press("Save", sheet)).toBeDisabled();
    chooseOption("Works at", "Rayong plant");
    expect(press("Save", sheet)).toBeEnabled();
  });

  it("locks the form while AI reads, and keeps a role AI doesn't know", async () => {
    places();
    const reading = held<unknown>();
    const propose = vi
      .fn<(args: unknown) => unknown>()
      .mockReturnValueOnce(reading.promise)
      .mockResolvedValueOnce({
        ok: true,
        value: { ok: true, value: { contact: { role: "OTHER" } } },
      });
    registerTestMutation(customers.setupAi.proposeCustomerSetup, propose);
    const { user } = openSection("details");
    await user.click(press("Edit Somchai"));
    const sheet = await screen.findByRole("dialog", { name: "Edit contact" });
    await user.click(press("Fill in with AI", sheet));
    const paste = within(sheet).getByRole("textbox", {
      name: "Paste the text",
    });
    await user.type(paste, "Khun Nok 089");
    // Pasted text that was not used yet is unsaved work.
    await nativeBack();
    await user.click(
      await screen.findByRole("button", { name: "Keep editing" }),
    );
    const phone = within(sheet).getByRole("textbox", { name: "Phone" });
    await user.type(phone, "1");
    await user.click(press("Fill in", sheet));
    expect(phone).toBeDisabled();
    expect(press("Save", sheet)).toBeDisabled();
    await reading.answer({
      ok: true,
      value: { ok: true, value: { contact: { phone: "089", role: "OTHER" } } },
    });
    expect(await within(sheet).findByText(/^Filled in\./)).toBeVisible();
    expect(phone).toHaveValue("089");
    expect(within(sheet).getByLabelText("Contact for")).toHaveTextContent(
      "Purchasing",
    );
    expect(press("Save", sheet)).toBeEnabled();
    await user.click(press("Fill in", sheet));
    expect(
      await within(sheet).findByText(
        "Nothing to fill in was found in this source.",
      ),
    ).toBeVisible();
    expect(within(sheet).queryByText(/^Filled in\./)).toBeNull();
  });

  it("stops a file on its way when the form goes, and never puts it on the customer", async () => {
    const put = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init.signal!.addEventListener("abort", () =>
            reject(init.signal!.reason),
          ),
        ),
    );
    vi.stubGlobal("fetch", put);
    const finish = vi.fn(async () => saved);
    registerTestMutation(
      customers.documents.startCustomerDocument,
      async () => ({
        ok: true,
        value: {
          status: "ready",
          method: "PUT",
          uploadUrl: "https://files.test/put",
          contentType: "application/pdf",
          documentId: "document-2",
        },
      }),
    );
    registerTestMutation(customers.documents.finishCustomerDocument, finish);
    try {
      const { user, view } = openSection("documents");
      await user.click(press("Add document"));
      const sheet = await screen.findByRole("dialog", { name: "Add document" });
      await user.upload(
        within(sheet).getByLabelText(/^File/),
        new File(["manual"], "manual.pdf", { type: "application/pdf" }),
      );
      await user.click(press("Upload", sheet));
      await waitFor(() => expect(put).toHaveBeenCalledOnce());
      const { signal } = put.mock.calls[0]![1];
      expect(signal!.aborted).toBe(false);
      view.unmount();
      expect(signal!.aborted).toBe(true);
      await act(async () => {});
      expect(finish).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("takes only an image for a packing reference photo", async () => {
    const { user } = openSection("documents");
    await user.click(press("Add document"));
    const sheet = await screen.findByRole("dialog", { name: "Add document" });
    const file = within(sheet).getByLabelText(/^File/);
    expect(file).toHaveAttribute("accept", expect.stringContaining("pdf"));
    await user.upload(
      file,
      new File(["manual"], "manual.pdf", { type: "application/pdf" }),
    );
    expect(press("Upload", sheet)).toBeEnabled();
    chooseOption("Kind", "Packing reference photo");
    expect(file).toHaveAttribute("accept", "image/jpeg,image/png,image/webp");
    expect(sheet).toHaveTextContent(
      "A packing reference photo must be an image.",
    );
    expect(press("Upload", sheet)).toBeDisabled();
  });

  it("links a document only once its file can be opened, and leaves a kind that ran out", async () => {
    const link = held<unknown>();
    registerTestMutation(
      customers.documents.signCustomerDocuments,
      () => link.promise,
    );
    const drawing = {
      ...manual,
      documentId: "document-2",
      kind: "DRAWING",
      title: "Lid drawing",
    };
    answer(customers.documents.listCustomerDocuments, [manual, drawing]);
    const { user } = openSection("documents");
    expect(screen.getByText("Packing manual")).toBeVisible();
    expect(screen.queryByRole("link", { name: /Packing manual/ })).toBeNull();
    await link.answer({
      ok: true,
      value: [
        { documentId: "document-1", url: "https://files.test/1" },
        { documentId: "document-2", url: "https://files.test/2" },
      ],
    });
    expect(
      await screen.findByRole("link", { name: /Packing manual/ }),
    ).toHaveAttribute("href", "https://files.test/1");
    await user.click(press(/^Drawing/));
    expect(screen.queryByText("Packing manual")).toBeNull();
    live(() => answer(customers.documents.listCustomerDocuments, [manual]));
    expect(screen.getByText("Packing manual")).toBeVisible();
    expect(press("All1")).toHaveAttribute("aria-pressed", "true");
  });

  it("waits for requirements, complaints and containers instead of calling them empty", async () => {
    for (const query of [
      customers.requirements.getCustomerRequirements,
      customers.records.listCustomerComplaints,
      customers.records.listCustomerContainers,
    ])
      delete server.answers[getFunctionName(query)];
    const { user } = openSection("details");
    const loading = screen.getAllByTestId("panel-LOADING").length;
    expect(screen.queryByText("No complaints yet.")).toBeNull();
    expect(screen.queryByText("No lent containers yet.")).toBeNull();
    // Nor can requirements be started over what may already be saved.
    await user.click(press("Add"));
    expect(
      screen.queryByRole("menuitem", { name: "Shipping requirements" }),
    ).toBeNull();
    live(() => {
      answer(customers.requirements.getCustomerRequirements, requirements);
      answer(customers.records.listCustomerComplaints, []);
      answer(customers.records.listCustomerContainers, []);
    });
    expect(screen.getByText("No complaints yet.")).toBeInTheDocument();
    // The page's other cards, which this test gives no answer, still load.
    expect(screen.queryAllByTestId("panel-LOADING")).toHaveLength(loading - 3);
  });

  it("saves requirements only when something would change, within the height limits", async () => {
    const { user } = openSection("details");
    await user.click(press("Add", card("Shipping requirements")));
    const sheet = await screen.findByRole("dialog", {
      name: "Shipping requirements",
    });
    await user.click(press("Add a rule", sheet));
    expect(press("Save", sheet)).toBeDisabled();
    const height = within(sheet).getByRole("textbox", { name: /metres/i });
    for (const [metres, allowed] of [
      ["1.2", true],
      ["0.05", false],
      ["11", false],
      ["Infinity", false],
    ] as const) {
      await user.clear(height);
      await user.type(height, metres);
      if (allowed) expect(press("Save", sheet)).toBeEnabled();
      else expect(press("Save", sheet)).toBeDisabled();
    }
  });

  it("compares what AI read again after a conflict, without reading it twice", async () => {
    answer(customers.requirements.getCustomerRequirements, requirements);
    const propose = vi.fn(async () => ({
      ok: true,
      value: {
        ok: true,
        value: { requirements: { palletType: "WOOD", rules: [] } },
      },
    }));
    const save = vi
      .fn<(args: unknown) => Promise<unknown>>()
      .mockResolvedValueOnce(refused("VERSION_CONFLICT"))
      .mockResolvedValueOnce(saved);
    registerTestMutation(customers.setupAi.proposeCustomerSetup, propose);
    registerTestMutation(customers.requirements.saveCustomerRequirements, save);
    const { user, page } = openSection("details");
    await user.click(press("Edit with AI"));
    const assist = await screen.findByRole("dialog", {
      name: "Edit requirements with AI",
    });
    await user.type(
      within(assist).getByRole("textbox", { name: "Customer’s text" }),
      "Wooden pallets",
    );
    await user.click(press("Review changes", assist));
    const review = await screen.findByTestId("requirements-review");
    await user.click(press("Save changes", review));
    const compare = await within(review).findByRole("button", {
      name: "Compare",
    });
    expect(compare).toBeDisabled();
    expect(press("Save changes", review)).toBeDisabled();
    live(() =>
      answer(customers.requirements.getCustomerRequirements, {
        ...requirements,
        labelNote: "Label on two sides",
        version: 3,
      }),
    );
    await user.click(compare);
    await user.click(press("Save changes", review));
    await closed();
    expect(propose).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedVersion: 3,
        palletType: "WOOD",
        labelNote: "Label on two sides",
      }),
    );
    await waitFor(() => expect(href()).toBe(page));
  });

  it("opens Compare on the document, without asking for pasted text first", async () => {
    answer(customers.requirements.getCustomerRequirements, {
      ...requirements,
      source: {
        documentId: "document-0",
        title: "Packing manual",
        revision: "Rev 4",
        replacement: {
          documentId: "document-1",
          title: "Packing manual",
          revision: "Rev 5",
        },
      },
    });
    delete server.answers[
      getFunctionName(customers.documents.listCustomerDocuments)
    ];
    openPage();
    await userEvent.click(press("Compare"));
    const assist = await screen.findByRole("dialog", {
      name: "Edit requirements with AI",
    });
    expect(within(assist).queryByRole("textbox")).toBeNull();
    expect(press("Review changes", assist)).toBeDisabled();
    live(() => answer(customers.documents.listCustomerDocuments, [manual]));
    expect(within(assist).queryByRole("textbox")).toBeNull();
    expect(within(assist).getByLabelText("Read from")).toHaveTextContent(
      "Packing manual · Rev 5",
    );
    expect(press("Review changes", assist)).toBeEnabled();
  });

  it("checks a complaint's quantity before it is sent", async () => {
    const { user } = openSection("details");
    await user.click(press("Add complaint"));
    const sheet = await screen.findByRole("dialog", { name: "Add complaint" });
    expect(within(sheet).getByLabelText(/^Date reported/)).not.toHaveValue("");
    await user.type(
      within(sheet).getByRole("textbox", {
        name: /^What the customer reported/,
      }),
      "Wrong label",
    );
    const quantity = within(sheet).getByRole("textbox", { name: /Quantity/ });
    for (const wrong of ["1000001", "Infinity", "-1"]) {
      await user.clear(quantity);
      await user.type(quantity, wrong);
      expect(press("Save", sheet)).toBeDisabled();
    }
    await user.clear(quantity);
    await user.type(quantity, "2.5");
    expect(press("Save", sheet)).toBeEnabled();
  });
});

describe("customers with something due", () => {
  const row = (id: string, group: string, extra: object = {}) => ({
    customerId: id,
    name: `Customer ${id}`,
    code: `C-${id}`,
    group,
    late: 0,
    today: 0,
    soon: 0,
    earliestOn: "2026-06-04",
    ...extra,
  });
  beforeEach(() => {
    answer(customers.due.listDueCustomers, {
      soonDays: 7,
      customers: [
        row("1", "LATE", { late: 2, soon: 1 }),
        row("2", "SOON", { soon: 4 }),
      ],
      unlinked: 3,
      undated: { jobs: 5, complete: true },
      complete: true,
    });
    answer(customers.catalogue.listCustomersPage, {
      status: "ready",
      page: [customer],
      isDone: true,
      continueCursor: "",
    });
  });

  it("lists each customer once by urgency, keeps the link's query and goes back to All", async () => {
    const user = userEvent.setup();
    const { container } = show(<CustomerCatalogue />);
    expect(await screen.findByText("Siam Steel")).toBeVisible();
    await user.click(screen.getByRole("radio", { name: /^Due/ }));
    const list = screen.getByTestId("customer-due-list");
    const late = within(list).getByRole("region", { name: /^Late/ });
    expect(within(late).getAllByRole("link")).toHaveLength(1);
    expect(within(late).getByRole("link")).toHaveAttribute(
      "href",
      "/master-data/customers/1",
    );
    expect(late).toHaveTextContent("2 jobs late · 1 job due soon");
    expect(
      within(list).getByRole("region", { name: /^Due in 7 days/ }),
    ).toHaveTextContent("Customer 2");
    expect(within(list).queryByRole("region", { name: /today/ })).toBeNull();
    expect(list).toHaveTextContent("3 more due jobs are not linked");
    expect(list).toHaveTextContent("Leaves out 5 jobs in stock");
    expect(window.location.search).toContain("origin=kept");
    expect(window.location.hash).toBe("#list");
    expect(await axe(container)).toHaveNoViolations();

    await nativeBack();
    expect(await screen.findByText("Siam Steel")).toBeVisible();
    expect(href()).toMatch(/\?origin=kept.*#list$/);
    expect(href()).not.toContain("DUE");
    await act(async () => {
      window.history.forward();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(screen.getByTestId("customer-due-list")).toBeVisible();
  });

  it("offers no Due list without warehouse access", async () => {
    server.permissions = ["masterData.customer.read"];
    show(<CustomerCatalogue />);
    expect(await screen.findByText("Siam Steel")).toBeVisible();
    expect(screen.queryByRole("radio", { name: /^Due/ })).toBeNull();
    expect(
      server.calls.some(({ name }) => name.endsWith(":listDueCustomers")),
    ).toBe(false);
  });
});
