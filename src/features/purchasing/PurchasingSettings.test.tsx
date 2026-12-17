import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";

const mocks = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  queryArgs: new Map<string, unknown>(),
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useQuery_experimental: ({
    query,
    args,
  }: {
    query: Parameters<typeof getFunctionName>[0];
    args: unknown;
  }) => {
    const data =
      args === "skip" ? undefined : mocks.queries.get(getFunctionName(query));
    return data === undefined
      ? { status: "pending" }
      : { status: "success", data };
  },
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(ref);
    mocks.queryArgs.set(name, args);
    const value = mocks.queries.get(name);
    if (args === "skip") return undefined;
    // A function answers by arguments, as a search does.
    return typeof value === "function" ? value(args) : value;
  },
}));
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceModule>()),
  // Purchasing settings need sign-in only: no warehouse is selected.
  useWorkspace: () => ({
    readiness: { kind: "DENIED", requestId: "r" },
    authenticated: true,
    denied: true,
    failed: false,
    permissionsReady: false,
    navigationPermissions: [],
    warehouses: [],
  }),
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ userId: "user-a", orgId: "org-a", sessionId: "session-a" }),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => window.location.pathname,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    children,
    prefetch: _prefetch,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean }) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({
    push: mocks.push,
    replace: mocks.replace,
    back: () => window.history.back(),
  }),
}));

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { chooseOption } from "@tests/fixtures/select-control";
import { api } from "../../../convex/_generated/api";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { PurchasingHub } from "./PurchasingHub";
import { PurchasingSettings } from "./PurchasingSettings";

const ACCESS = getFunctionName(api.procurement.requests.access);
const LIST_MINE = getFunctionName(api.procurement.requests.listMine);
const LIST_ASSIGNED = getFunctionName(api.procurement.approvals.listAssigned);
const LIST_ORDERS = getFunctionName(api.procurement.orders.listQueue);
const SUPPLIERS = getFunctionName(api.procurement.policy.overview);
const RELEASE = getFunctionName(api.procurement.releaseRules.overview);
const DECISIONS = getFunctionName(api.procurement.releaseRules.decisions);
const APPROVERS = getFunctionName(api.procurement.policy.approverOptions);
const SAVE_SUPPLIER = api.procurement.policy.saveSupplier;
const SAVE_RULE = api.procurement.policy.saveRule;
const SET_OWNER = api.procurement.policy.setPolicyOwner;
const PUBLISH = api.procurement.releaseRules.publishRule;
const SET_PAUSE = api.procurement.releaseRules.setPause;

const POLICY = "procurement.policy.manage";
const RELEASE_ADMIN = "procurement.release.manage";
const ORIGIN = "/th/purchasing?view=orders#queue";
const SETTINGS_URL = "/en/purchasing/settings?section=release#rules";
const denied = { ok: false, requestId: "r", denial: {} };
const accepted = (id = "x-1") => ({
  ok: true,
  value: { ok: true, id, replayed: false },
});
const owner = { userId: "u-1", name: "Owner" };
const siam = {
  supplierId: "s-1",
  name: "Siam Safety",
  status: "ACTIVE" as const,
  currency: "THB",
  contactEmail: "po@siam.example",
  contactEmailVerified: true,
  dispatchOptIn: true,
  version: 3,
};
const organizationRule = {
  ruleId: "r-2",
  scope: "ORGANIZATION" as const,
  version: 2,
  mode: "DRY_RUN" as const,
  currency: "THB",
  perOrderLimitMinor: 100_000,
  dailyLimitMinor: 500_000,
  windowDays: 90,
  priceVarianceBasisPoints: 500,
  timeZone: "Asia/Bangkok",
  createdAt: 1,
  createdBy: owner,
};
const release = (overrides: object = {}) => ({
  ok: true,
  value: {
    configured: true,
    canEnable: true,
    organization: {
      current: organizationRule,
      history: [
        organizationRule,
        { ...organizationRule, ruleId: "r-1", version: 1 },
      ],
      pause: { paused: false, version: 0 },
      usage: {
        day: "2026-11-30",
        currency: "THB",
        reservedMinor: 60_000,
        simulatedMinor: 0,
        dailyLimitMinor: 500_000,
      },
    },
    suppliers: [
      {
        ...siam,
        rule: {
          ...organizationRule,
          ruleId: "r-s",
          scope: "SUPPLIER" as const,
          version: 1,
          dailyLimitMinor: undefined,
        },
        pause: { paused: false, version: 0 },
      },
    ],
    ...overrides,
  },
});
const decision = {
  decisionId: "d-1",
  orderId: "po-7",
  orderNumber: "PO-000007",
  revision: 1,
  supplierName: "Siam Safety",
  mode: "DRY_RUN" as const,
  outcome: "HELD" as const,
  reasons: ["PRICE_VARIANCE" as const],
  organizationRuleVersion: 2,
  supplierRuleVersion: 1,
  totalMinor: 60_000,
  currency: "THB",
  day: "2026-11-30",
  basis: [],
  evaluatedAt: 1,
};

const productionRule = {
  ruleId: "rule1",
  name: "Production approvals",
  priority: 1,
  department: "Production",
  currency: "THB",
  minTotalMinor: 0,
  maxTotalMinor: 5_000_000,
  // u-9 can no longer approve.
  approverUserIds: ["u-2", "u-9"],
  status: "ACTIVE" as const,
  version: 2,
};
/** The policy view with one approval rule and an owner, version 4. */
function withApprovalRules() {
  mocks.queries.set(SUPPLIERS, {
    ok: true,
    value: {
      configured: true,
      policyOwnerUserId: "u-1",
      policyVersion: 4,
      suppliers: [siam],
      rules: [productionRule],
    },
  });
  mocks.queries.set(APPROVERS, {
    ok: true,
    value: {
      items: [owner, { userId: "u-2", name: "Approver" }, manee],
      isDone: true,
    },
  });
}
const manee = { userId: "u-3", name: "Manee" };

let stopHistory: (() => void) | undefined;
const grant = (...permissions: string[]) =>
  mocks.queries.set(ACCESS, { ok: true, value: { permissions } });
beforeEach(() => {
  window.history.replaceState({}, "", "/");
  window.sessionStorage.clear();
  mocks.queries.clear();
  mocks.queryArgs.clear();
  grant(POLICY, RELEASE_ADMIN);
  mocks.queries.set(SUPPLIERS, {
    ok: true,
    value: {
      configured: true,
      policyVersion: 1,
      suppliers: [siam],
      rules: [],
    },
  });
  mocks.queries.set(RELEASE, release());
  mocks.queries.set(DECISIONS, {
    ok: true,
    value: { items: [decision], isDone: true },
  });
  mocks.replace.mockReset();
  mocks.push.mockReset();
});
afterEach(() => {
  cleanup();
  stopHistory?.();
  stopHistory = undefined;
});

const render = (ui: ReactNode, locale: "en" | "th" = "en") =>
  renderWithIntl(<NavigationGuardProvider>{ui}</NavigationGuardProvider>, {
    locale,
    workspace: false,
    preserveProviders: true,
  });
const href = () =>
  window.location.pathname + window.location.search + window.location.hash;
function openFrom(origin: string, current: string) {
  window.history.replaceState({ appNavigationIndex: 0 }, "", origin);
  stopHistory = trackAppHistory();
  window.history.pushState({}, "", current);
}
async function nativeBack() {
  await act(async () => {
    window.history.back();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
}
async function nativeForward() {
  await act(async () => {
    const forwarded = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true }),
    );
    window.history.forward();
    await forwarded;
  });
}

describe("Purchasing settings", () => {
  it.each([
    [POLICY, "Approval rules", /A submitted request goes to the approvers/],
    [RELEASE_ADMIN, "Automatic release", /Repeat orders can be sent/],
  ] as const)(
    "opens section help for %s and returns with Back",
    async (permission, title, body) => {
      openFrom(ORIGIN, SETTINGS_URL);
      grant(permission);
      render(<PurchasingSettings />);
      const section = screen.getByRole("region", { name: title });
      expect(screen.queryByText(body)).toBeNull();
      fireEvent.click(
        within(section).getByRole("button", { name: `About ${title}` }),
      );
      expect(
        within(screen.getByRole("dialog", { name: title })).getByText(body),
      ).toBeVisible();
      await nativeBack();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(href()).toBe(SETTINGS_URL);
      await nativeBack();
      await waitFor(() => expect(href()).toBe(ORIGIN));
    },
  );

  it("shows each settings section only with its grant and links from the hub for authorized users only", () => {
    grant(POLICY);
    const view = render(<PurchasingSettings />);
    expect(screen.getByTestId("purchasing-settings-suppliers")).toBeVisible();
    expect(screen.getByTestId("purchasing-settings-approvals")).toBeVisible();
    expect(screen.queryByTestId("purchasing-settings-release")).toBeNull();
    expect(screen.getByText("Email verified")).toBeVisible();
    view.unmount();

    grant(RELEASE_ADMIN);
    const release = render(<PurchasingSettings />);
    const section = screen.getByTestId("purchasing-settings-release");
    expect(screen.queryByTestId("purchasing-settings-suppliers")).toBeNull();
    expect(screen.queryByTestId("purchasing-settings-approvals")).toBeNull();
    expect(mocks.queryArgs.get(APPROVERS)).toBe("skip");
    expect(section).toHaveTextContent("Dry run");
    expect(section).toHaveTextContent("Version 2");
    expect(screen.getByTestId("purchasing-release-usage")).toHaveTextContent(
      "2026-11-30",
    );
    // The decision log explains a hold with its rule versions.
    expect(section).toHaveTextContent(
      "A price differs from the last issued price by more than the allowed variance.",
    );
    expect(section).toHaveTextContent(
      "Dry run · organization rule version 2 · supplier rule version 1",
    );
    expect(within(section).getByText("PO-000007")).toBeVisible();
    expect(
      within(section).queryByRole("link", { name: "PO-000007" }),
    ).toBeNull();
    release.unmount();

    // The hub links to settings only for a settings grant.
    mocks.queries.set(LIST_MINE, {
      ok: true,
      value: { items: [], isDone: true },
    });
    mocks.queries.set(LIST_ASSIGNED, denied);
    mocks.queries.set(LIST_ORDERS, denied);
    grant("procurement.request.own");
    const hub = render(<PurchasingHub />);
    expect(screen.queryByTestId("purchasing-settings-link")).toBeNull();
    hub.unmount();
    grant("procurement.request.own", RELEASE_ADMIN);
    render(<PurchasingHub />);
    expect(screen.getByTestId("purchasing-settings-link")).toHaveAttribute(
      "href",
      "/purchasing/settings",
    );
  });

  it("filters both supplier directories without adding a Back step", async () => {
    openFrom(ORIGIN, SETTINGS_URL);
    render(<PurchasingSettings />);
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Find supplier by name" }),
      {
        target: { value: " Siam " },
      },
    );
    await waitFor(() => {
      expect(mocks.queryArgs.get(SUPPLIERS)).toEqual({
        supplierNamePrefix: "Siam",
      });
      expect(mocks.queryArgs.get(RELEASE)).toEqual({
        supplierNamePrefix: "Siam",
      });
    });
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("native Back closes the supplier dialog before leaving settings, and Cancel then the next Back leaves for the actual origin", async () => {
    openFrom(ORIGIN, SETTINGS_URL);
    render(<PurchasingSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Siam Safety" }));
    expect(
      await screen.findByRole("dialog", { name: "Edit Siam Safety" }),
    ).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(href()).toBe(SETTINGS_URL);
    fireEvent.click(screen.getByRole("button", { name: "Edit Siam Safety" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(SETTINGS_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("restores a live settings confirmation on Forward and clears its entry on remount", async () => {
    openFrom(ORIGIN, SETTINGS_URL);
    const view = render(<PurchasingSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Siam Safety" }));
    await screen.findByRole("dialog", { name: "Edit Siam Safety" });
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await nativeForward();
    expect(
      await screen.findByRole("dialog", { name: "Edit Siam Safety" }),
    ).toBeVisible();
    view.unmount();
    render(<PurchasingSettings />);
    await waitFor(() => expect(href()).toBe(SETTINGS_URL));
    expect(screen.queryByRole("dialog")).toBeNull();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("asks before discarding a dirty supplier draft, keeps it on Keep editing and closes on Discard changes", async () => {
    openFrom(ORIGIN, SETTINGS_URL);
    render(<PurchasingSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Add supplier" }));
    const dialog = await screen.findByRole("dialog", { name: "Add supplier" });
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Supplier name/ }),
      { target: { value: "Bangna Tools" } },
    );
    await nativeBack();
    const guard = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    fireEvent.click(
      within(guard).getByRole("button", { name: "Keep editing" }),
    );
    expect(screen.getByDisplayValue("Bangna Tools")).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const next = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    fireEvent.click(
      within(next).getByRole("button", { name: "Discard changes" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(SETTINGS_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("lets purchasing policy administrators maintain approval rules from Settings", async () => {
    grant(POLICY);
    withApprovalRules();
    const save = vi
      .fn()
      .mockResolvedValueOnce(accepted("rule2"))
      .mockResolvedValueOnce(accepted("rule1"));
    registerTestMutation(SAVE_RULE, save);
    render(<PurchasingSettings />);
    const section = screen.getByTestId("purchasing-settings-approvals");
    expect(within(section).getByText("Production approvals")).toBeVisible();
    expect(section).toHaveTextContent("Policy owner: Owner");
    expect(section).toHaveTextContent(
      "Priority 1 · Production · Any category · THB 0.00 to THB 50,000.00",
    );
    expect(section).toHaveTextContent(
      "Approvers: Approver, No longer an approver",
    );

    fireEvent.click(
      within(section).getByRole("button", { name: "Add approval rule" }),
    );
    let dialog = await screen.findByRole("dialog", {
      name: "Add approval rule",
    });
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Rule name/ }),
      { target: { value: "Office supplies" } },
    );
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Priority/ }),
      {
        target: { value: "2" },
      },
    );
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Category/ }),
      {
        target: { value: "Stationery" },
      },
    );
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Manee" }));
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Save rule" }),
      );
    });
    expect(save).toHaveBeenLastCalledWith({
      requestId: expect.any(String),
      name: "Office supplies",
      priority: 2,
      department: "",
      category: "Stationery",
      currency: "THB",
      minTotalMinor: 0,
      approverUserIds: ["u-3"],
      status: "ACTIVE",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Editing keeps the opened version and can drop a former approver.
    fireEvent.click(
      within(section).getByRole("button", {
        name: "Edit Production approvals",
      }),
    );
    dialog = await screen.findByRole("dialog", {
      name: "Edit Production approvals",
    });
    const former = within(dialog).getByRole("checkbox", {
      name: "No longer an approver",
    });
    expect(former).toBeChecked();
    fireEvent.click(former);
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Save rule" }),
      );
    });
    expect(save).toHaveBeenLastCalledWith({
      requestId: expect.any(String),
      ruleId: "rule1",
      expectedVersion: 2,
      name: "Production approvals",
      priority: 1,
      department: "Production",
      category: "",
      currency: "THB",
      minTotalMinor: 0,
      maxTotalMinor: 5_000_000,
      approverUserIds: ["u-2"],
      status: "ACTIVE",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("searches approvers by name when more members can approve than one answer lists", async () => {
    grant(POLICY);
    withApprovalRules();
    mocks.queries.set(APPROVERS, (args: { search?: string }) => ({
      ok: true,
      value:
        args.search === undefined
          ? {
              items: [owner, { userId: "u-2", name: "Approver" }],
              isDone: false,
            }
          : { items: args.search === "Man" ? [manee] : [], isDone: true },
    }));
    const save = vi.fn().mockResolvedValueOnce(accepted("rule2"));
    registerTestMutation(SAVE_RULE, save);
    render(<PurchasingSettings />);
    const section = screen.getByTestId("purchasing-settings-approvals");
    fireEvent.click(
      within(section).getByRole("button", { name: "Add approval rule" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Add approval rule",
    });
    expect(
      within(dialog).queryByRole("checkbox", { name: "Manee" }),
    ).toBeNull();
    const search = within(dialog).getByRole("searchbox", {
      name: "Find an approver by name",
    });
    fireEvent.change(search, { target: { value: "Man" } });
    expect(mocks.queryArgs.get(APPROVERS)).toEqual({ search: "Man" });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Manee" }));
    // A member chosen from a search stays chosen, by name, once it clears.
    fireEvent.change(search, { target: { value: "" } });
    expect(
      within(dialog).getByRole("checkbox", { name: "Manee" }),
    ).toBeChecked();
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Rule name/ }),
      { target: { value: "Office supplies" } },
    );
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Priority/ }),
      { target: { value: "2" } },
    );
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Save rule" }),
      );
    });
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ approverUserIds: ["u-3"] }),
    );
  });

  it("opens orphaned approval recovery, cancels with Back and submits a reviewed reassignment", async () => {
    openFrom(ORIGIN, SETTINGS_URL);
    grant(POLICY);
    withApprovalRules();
    mocks.queries.set(getFunctionName(api.procurement.approvals.listOrphaned), {
      ok: true,
      value: {
        items: [
          {
            purchaseRequestId: "r-1",
            number: "PR-1001",
            title: "Repair",
            version: 7,
            revision: 2,
          },
        ],
        isDone: true,
      },
    });
    const reassign = vi.fn().mockResolvedValue(accepted("r-1"));
    registerTestMutation(api.procurement.approvals.reassignOrphaned, reassign);
    render(<PurchasingSettings />);
    const trigger = screen.getByRole("button", { name: "Reassign approval" });
    fireEvent.click(trigger);
    expect(await screen.findByRole("dialog")).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog");
    chooseOption("Submitted request", "PR-1001 · Repair");
    chooseOption("Replacement approver", "Manee");
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Coverage change" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save reassignment" }),
    );
    await waitFor(() =>
      expect(reassign).toHaveBeenCalledExactlyOnceWith({
        requestId: expect.any(String),
        purchaseRequestId: "r-1",
        expectedVersion: 7,
        expectedRevision: 2,
        replacementApproverUserId: "u-3",
        reason: "Coverage change",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("native Back closes the policy owner dialog before leaving settings, and a saved owner consumes its entry", async () => {
    openFrom(ORIGIN, SETTINGS_URL);
    grant(POLICY);
    withApprovalRules();
    const setOwner = vi.fn().mockResolvedValue(accepted("settings"));
    registerTestMutation(SET_OWNER, setOwner);
    render(<PurchasingSettings />);
    fireEvent.click(
      screen.getByRole("button", { name: "Change policy owner" }),
    );
    expect(
      await screen.findByRole("dialog", {
        name: "Change the purchasing policy owner?",
      }),
    ).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(href()).toBe(SETTINGS_URL);
    fireEvent.click(
      screen.getByRole("button", { name: "Change policy owner" }),
    );
    const dialog = await screen.findByRole("dialog");
    chooseOption("Policy owner", "Approver");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Save policy owner" }),
      );
    });
    expect(setOwner).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      policyOwnerUserId: "u-2",
      expectedPolicyVersion: 4,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(SETTINGS_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("a changed contact email clears its verification before the supplier is saved", async () => {
    const save = vi.fn().mockResolvedValue(accepted("s-1"));
    registerTestMutation(SAVE_SUPPLIER, save);
    render(<PurchasingSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Siam Safety" }));
    const dialog = await screen.findByRole("dialog");
    const verified = within(dialog).getByRole("checkbox", {
      name: /This email is verified/,
    });
    expect(verified).toBeChecked();
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Contact email/ }),
      { target: { value: "orders@siam.example" } },
    );
    expect(verified).not.toBeChecked();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Save supplier" }),
      );
    });
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        supplierId: "s-1",
        expectedVersion: 3,
        contactEmail: "orders@siam.example",
        contactEmailVerified: false,
        dispatchOptIn: true,
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps a pending rule publish protected from native Back and consumes its dialog when the write settles", async () => {
    openFrom(ORIGIN, SETTINGS_URL);
    let finish: (() => void) | undefined;
    const publish = vi.fn(
      () =>
        new Promise<ReturnType<typeof accepted>>((resolve) => {
          finish = () => resolve(accepted("r-3"));
        }),
    );
    registerTestMutation(PUBLISH, publish);
    render(<PurchasingSettings />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Publish new version of the organization rule",
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Publish organization rule",
    });
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Per-order limit/ }),
      { target: { value: "1,500.50" } },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    expect(publish).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      expectedVersion: 2,
      mode: "DRY_RUN",
      currency: "THB",
      perOrderLimitMinor: 150_050,
      dailyLimitMinor: 500_000,
      windowDays: 90,
      priceVarianceBasisPoints: 500,
    });
    await nativeBack();
    expect(dialog).toBeVisible();
    await act(async () => finish?.());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(SETTINGS_URL));
    await nativeForward();
    await waitFor(() => expect(href()).toBe(SETTINGS_URL));
    expect(screen.queryByRole("dialog")).toBeNull();
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("submits the supplier version the editor opened with after a reactive update", async () => {
    openFrom(ORIGIN, SETTINGS_URL);
    const save = vi.fn().mockResolvedValue({
      ok: true,
      value: { ok: false, code: "VERSION_CONFLICT" },
    });
    registerTestMutation(SAVE_SUPPLIER, save);
    const view = render(<PurchasingSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Siam Safety" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Edit Siam Safety",
    });
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Supplier name" }),
      {
        target: { value: "Siam Safety Supplies" },
      },
    );
    mocks.queries.set(SUPPLIERS, {
      ok: true,
      value: {
        configured: true,
        policyVersion: 1,
        suppliers: [{ ...siam, version: 4, dispatchOptIn: false }],
        rules: [],
      },
    });
    view.rerender(
      <NavigationGuardProvider>
        <PurchasingSettings />
      </NavigationGuardProvider>,
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save supplier" }),
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Siam Safety Supplies",
        expectedVersion: 3,
      }),
    );
    await waitFor(() => expect(dialog).toBeVisible());
  });

  it("completes a supplier save even when the renamed supplier leaves the filtered results", async () => {
    openFrom(ORIGIN, SETTINGS_URL);
    let finish!: () => void;
    registerTestMutation(
      SAVE_SUPPLIER,
      () =>
        new Promise<ReturnType<typeof accepted>>((resolve) => {
          finish = () => resolve(accepted(siam.supplierId));
        }),
    );
    const view = render(<PurchasingSettings />);
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Find supplier by name" }),
      {
        target: { value: "Siam" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit Siam Safety" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Edit Siam Safety",
    });
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: /Supplier name/ }),
      {
        target: { value: "Pacific Safety" },
      },
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save supplier" }),
    );
    mocks.queries.set(SUPPLIERS, {
      ok: true,
      value: { configured: true, policyVersion: 1, suppliers: [], rules: [] },
    });
    view.rerender(
      <NavigationGuardProvider>
        <PurchasingSettings />
      </NavigationGuardProvider>,
    );
    await nativeBack();
    expect(dialog).toBeVisible();
    await act(async () => finish());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("offers enabling only to the policy owner or an administrator and shows a refusal in the dialog", async () => {
    mocks.queries.set(RELEASE, release({ canEnable: false }));
    const publish = vi.fn().mockResolvedValue({
      ok: true,
      value: { ok: false, code: "DRY_RUN_REQUIRED" },
    });
    registerTestMutation(PUBLISH, publish);
    render(<PurchasingSettings />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Publish new version for Siam Safety",
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Publish rule for Siam Safety",
    });
    expect(dialog).toHaveTextContent(
      "Only the policy owner or a policy administrator can enable sending.",
    );
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    });
    expect(publish).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      supplierId: "s-1",
      expectedVersion: 1,
      currency: "THB",
      mode: "DRY_RUN",
      perOrderLimitMinor: 100_000,
    });
    expect(
      await within(dialog).findByText(
        "Run these settings in dry-run mode and review an order that would release before enabling.",
      ),
    ).toBeVisible();
  });

  it("completes a supplier pause even when its row leaves the filtered results", async () => {
    openFrom(ORIGIN, SETTINGS_URL);
    let finish!: () => void;
    registerTestMutation(
      SET_PAUSE,
      () =>
        new Promise<ReturnType<typeof accepted>>((resolve) => {
          finish = () => resolve(accepted("p-1"));
        }),
    );
    const view = render(<PurchasingSettings />);
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Find supplier by name" }),
      {
        target: { value: "Siam" },
      },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Pause sending to Siam Safety" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Pause sending to Siam Safety",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Pause sending" }),
    );
    mocks.queries.set(RELEASE, release({ suppliers: [] }));
    view.rerender(
      <NavigationGuardProvider>
        <PurchasingSettings />
      </NavigationGuardProvider>,
    );
    await nativeBack();
    expect(dialog).toBeVisible();
    await act(async () => finish());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
  });

  it("pauses sending with a reason, and offers resume only to the policy owner or an administrator", async () => {
    openFrom(ORIGIN, SETTINGS_URL);
    let finish!: () => void;
    const pause = vi.fn(
      () =>
        new Promise<ReturnType<typeof accepted>>((resolve) => {
          finish = () => resolve(accepted("p-1"));
        }),
    );
    registerTestMutation(SET_PAUSE, pause);
    const view = render(<PurchasingSettings />);
    fireEvent.click(
      screen.getAllByRole("button", { name: "Pause sending" })[0]!,
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Pause sending to suppliers?",
    });
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "Provider incident" },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Pause sending" }),
      );
    });
    expect(pause).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      paused: true,
      expectedVersion: 0,
      note: "Provider incident",
    });
    const paused = {
      paused: true,
      version: 1,
      changedAt: 1,
      changedBy: owner,
    };
    const base = release().value;
    mocks.queries.set(
      RELEASE,
      release({
        organization: { ...base.organization, pause: paused },
      }),
    );
    view.rerender(
      <NavigationGuardProvider>
        <PurchasingSettings />
      </NavigationGuardProvider>,
    );
    await nativeBack();
    expect(dialog).toBeVisible();
    await act(async () => finish());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(href()).toBe(SETTINGS_URL));
    await nativeBack();
    await waitFor(() => expect(href()).toBe(ORIGIN));
    view.unmount();

    mocks.queries.set(
      RELEASE,
      release({
        canEnable: false,
        organization: { ...base.organization, pause: paused },
      }),
    );
    render(<PurchasingSettings />, "th");
    expect(screen.getByText("หยุดชั่วคราว")).toBeVisible();
    expect(screen.queryByRole("button", { name: "ส่งต่อ" })).toBeNull();
    expect(
      screen.getByText("เจ้าของนโยบายหรือผู้ดูแลนโยบายเป็นผู้เริ่มส่งต่อ"),
    ).toBeVisible();
  });
});
