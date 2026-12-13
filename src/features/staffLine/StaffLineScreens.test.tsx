import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import {
  configuredEnvironment,
  renderWithIntl,
} from "@tests/fixtures/intl-render";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import type { ComponentProps, ReactElement } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import MyLinePage from "@/app/[locale]/(desktop)/my-line/page";
import StaffLinePage from "@/app/[locale]/(desktop)/staff-line/page";
import { trackAppHistory } from "@/lib/browser/appHistory";
import {
  staffLineRefs,
  type StaffLineConnection,
  type StaffLineContext,
} from "@/lib/convex/staffLineApi";
import { canOpenTarget, DESKTOP_NAVIGATION, ROUTES } from "@/lib/navigation";

import { MessagesTab } from "./MessagesTab";
import { StaffLineConnection as ConnectionTab } from "./StaffLineConnection";

type Ref = Parameters<typeof getFunctionName>[0];
const mocks = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  actions: new Map<string, Mock<(args: unknown) => Promise<unknown>>>(),
  replace: vi.fn(),
}));

vi.mock("next-intl/server", () => ({ setRequestLocale: vi.fn() }));
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useAction: (ref: Ref) => {
    const name = getFunctionName(ref);
    return (args: unknown) => {
      const handler = mocks.actions.get(name);
      return handler
        ? handler(args)
        : Promise.reject(new Error(`Unexpected test action: ${name}`));
    };
  },
  useQuery: (ref: Ref, args: unknown) =>
    args === "skip" ? undefined : mocks.queries.get(getFunctionName(ref)),
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({
    push: vi.fn(),
    replace: mocks.replace,
    back: () => window.history.back(),
  }),
}));

const MANAGE = ["staffLine.read", "staffLine.manage"];
const ACTIVE: StaffLineConnection = {
  name: "Yongkit Staff",
  basicId: "@yongstaff",
  state: "active",
  enabled: false,
  webhookPath: "/webhooks/staff-line/00000000-0000-4000-8000-000000000001",
  identityVerifiedAt: Date.UTC(2026, 11, 1),
};
const params = Promise.resolve({ locale: "en" });

const setQuery = (ref: Ref, value: unknown) =>
  mocks.queries.set(getFunctionName(ref), value);
const setStatus = (connection: StaffLineConnection | null) =>
  setQuery(staffLineRefs.status, { ok: true, value: { connection } });
const setAction = (ref: Ref, handler: (args: unknown) => Promise<unknown>) => {
  const spy = vi.fn(handler);
  mocks.actions.set(getFunctionName(ref), spy);
  return spy;
};
const ok = <T,>(value: T) => ({ ok: true, requestId: "r", value });

async function render(page: Promise<ReactElement>, grants = MANAGE) {
  return renderWithIntl(
    <EffectiveGrantsProvider value={{ ready: true, grantedCodes: grants }}>
      <NavigationGuardProvider>{await page}</NavigationGuardProvider>
    </EffectiveGrantsProvider>,
    { locale: "en", environment: configuredEnvironment, workspace: false },
  );
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(new RegExp(label)), {
    target: { value },
  });

let stopHistory: (() => void) | undefined;
beforeEach(() => {
  mocks.queries.clear();
  mocks.actions.clear();
  mocks.replace.mockReset();
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/staff-line");
  stopHistory = trackAppHistory();
});
afterEach(() => stopHistory?.());

describe("Staff LINE navigation", () => {
  const item = DESKTOP_NAVIGATION.find(
    (section) => section.labelKey === "sectionAdmin",
  )!.items.find((entry) => entry.href === ROUTES.staffLine);

  it("sits in the admin section and needs Staff LINE Read", () => {
    expect(item?.permissionCodes).toEqual(["staffLine.read"]);
    expect(canOpenTarget({ key: "admin.staffLine" }, ["staffLine.read"])).toBe(
      true,
    );
  });

  it("is hidden without the entitlement, which removes staffLine codes from grants", () => {
    expect(
      canOpenTarget({ key: "admin.staffLine" }, ["access.roles.read"]),
    ).toBe(false);
  });
});

describe("Staff LINE connection", () => {
  it("connects new keys without echoing them and starts Off", async () => {
    setStatus(null);
    const connect = setAction(staffLineRefs.connect, async () =>
      ok({ connected: true }),
    );
    await render(StaffLinePage({ params }));
    fill("Channel secret", "  secret-1  ");
    fill("Channel access token", "token-1");
    expect(screen.getByLabelText(/Channel secret/)).toHaveAttribute(
      "type",
      "password",
    );
    fireEvent.click(button("Connect"));
    await waitFor(() =>
      expect(connect).toHaveBeenCalledWith({
        channelSecret: "secret-1",
        accessToken: "token-1",
      }),
    );
    await screen.findByText("Connected.");
    expect(screen.getByLabelText(/Channel secret/)).toHaveValue("");
    expect(screen.getByLabelText(/Channel access token/)).toHaveValue("");
  });

  it("asks for both keys before connecting", async () => {
    setStatus(null);
    await render(StaffLinePage({ params }));
    fill("Channel secret", "secret-only");
    fireEvent.click(button("Connect"));
    expect(
      await screen.findByText(
        "Paste both the channel secret and the access token.",
      ),
    ).toBeVisible();
  });

  it("shows the bot, the webhook URL and the switch, and turns it On", async () => {
    setStatus(ACTIVE);
    const setEnabled = vi.fn(async () => ok({ changed: true }));
    registerTestMutation(staffLineRefs.setEnabled, setEnabled);
    await render(StaffLinePage({ params }));
    const account = screen.getByTestId("staff-line-account");
    expect(within(account).getByText("Yongkit Staff")).toBeVisible();
    expect(within(account).getByText("@yongstaff")).toBeVisible();
    expect(screen.getByTestId("staff-line-webhook-url")).toHaveTextContent(
      "https://example.convex.site/webhooks/staff-line/00000000-0000-4000-8000-000000000001",
    );
    const toggle = screen.getByRole("switch", {
      name: "Answer staff messages",
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(setEnabled).toHaveBeenCalledWith({ enabled: true }),
    );
  });

  describe("replies this month", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      // 1 December 2026, 00:30 in Bangkok.
      vi.setSystemTime(Date.UTC(2026, 10, 30, 17, 30));
    });
    afterEach(() => vi.useRealTimers());

    it("shows replies LINE accepted this Bangkok month", async () => {
      setQuery(staffLineRefs.status, {
        ok: true,
        value: {
          connection: ACTIVE,
          replies: { month: "2026-12", count: 1234 },
        },
      });
      await render(StaffLinePage({ params }));
      const replies = screen.getByTestId("staff-line-replies");
      expect(within(replies).getByText("Replies this month")).toBeVisible();
      expect(within(replies).getByText("1,234")).toBeVisible();
    });

    it("shows 0 when the newest count is from an earlier month", async () => {
      setQuery(staffLineRefs.status, {
        ok: true,
        value: {
          connection: ACTIVE,
          replies: { month: "2026-11", count: 80 },
        },
      });
      await render(StaffLinePage({ params }));
      expect(screen.getByTestId("staff-line-replies")).toHaveTextContent(
        /Replies this month.*0$/,
      );
    });

    it("shows the Thai label on the Thai page", () => {
      renderWithIntl(
        <ConnectionTab
          connection={ACTIVE}
          replies={{ month: "2026-12", count: 7 }}
          canManage={false}
        />,
        { locale: "th", environment: configuredEnvironment, workspace: false },
      );
      const replies = screen.getByTestId("staff-line-replies");
      expect(within(replies).getByText("ข้อความตอบกลับเดือนนี้")).toBeVisible();
      expect(within(replies).getByText("7")).toBeVisible();
    });
  });

  it("warns that every link ends before replacing keys with another bot", async () => {
    setStatus(ACTIVE);
    const connect = setAction(staffLineRefs.connect, async (args) => {
      if ((args as { confirmEndLinks?: boolean }).confirmEndLinks)
        return ok({ connected: true });
      throw new ConvexError({ code: "CONFIRM_END_LINKS", requestId: "r" });
    });
    await render(StaffLinePage({ params }));
    fireEvent.click(button("Replace keys"));
    fill("Channel secret", "other-secret");
    fill("Channel access token", "other-token");
    fireEvent.click(button("Connect"));
    const warning = await screen.findByTestId("staff-line-end-links");
    expect(warning).toHaveTextContent(
      "Every link ends; people get Link your account on their next message.",
    );
    expect(connect).toHaveBeenCalledTimes(1);

    // Cancel keeps the keys and links: nothing else is sent.
    fireEvent.click(within(warning).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("staff-line-end-links")).toBeNull();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/Channel secret/)).toHaveValue("other-secret");

    fireEvent.click(button("Connect"));
    fireEvent.click(
      within(await screen.findByTestId("staff-line-end-links")).getByRole(
        "button",
        { name: "Connect and end links" },
      ),
    );
    await waitFor(() =>
      expect(connect).toHaveBeenLastCalledWith({
        channelSecret: "other-secret",
        accessToken: "other-token",
        confirmEndLinks: true,
      }),
    );
    await screen.findByText("Connected.");
    expect(screen.queryByTestId("staff-line-end-links")).toBeNull();
  });

  it("disconnects and removes after confirming, and Back closes a dialog without leaving", async () => {
    setStatus(ACTIVE);
    const disconnect = vi.fn(async () => ok({ changed: true }));
    registerTestMutation(staffLineRefs.disconnect, disconnect);
    const remove = setAction(staffLineRefs.remove, async () =>
      ok({ changed: true }),
    );
    await render(StaffLinePage({ params }));

    fireEvent.click(button("Disconnect"));
    expect(screen.getByTestId("staff-line-disconnect-dialog")).toBeVisible();
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.queryByTestId("staff-line-disconnect-dialog")).toBeNull(),
    );
    expect(window.location.pathname).toBe("/en/staff-line");
    expect(disconnect).not.toHaveBeenCalled();

    fireEvent.click(button("Disconnect"));
    fireEvent.click(
      within(screen.getByTestId("staff-line-disconnect-dialog")).getByRole(
        "button",
        { name: "Disconnect" },
      ),
    );
    await waitFor(() => expect(disconnect).toHaveBeenCalledWith({}));
    await waitFor(() =>
      expect(screen.queryByTestId("staff-line-disconnect-dialog")).toBeNull(),
    );

    fireEvent.click(button("Remove account"));
    fireEvent.click(
      within(screen.getByTestId("staff-line-remove-dialog")).getByRole(
        "button",
        { name: "Remove account" },
      ),
    );
    await waitFor(() => expect(remove).toHaveBeenCalledWith({}));
    await waitFor(() =>
      expect(screen.queryByTestId("staff-line-remove-dialog")).toBeNull(),
    );
    expect(window.location.pathname).toBe("/en/staff-line");
  });

  it("is read-only without Staff LINE Manage", async () => {
    setStatus(ACTIVE);
    await render(StaffLinePage({ params }), ["staffLine.read"]);
    expect(screen.getByTestId("staff-line-read-only")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove account" })).toBeNull();
    expect(screen.queryByTestId("staff-line-replace-keys")).toBeNull();
    expect(
      screen.getByRole("switch", { name: "Answer staff messages" }),
    ).toBeDisabled();
  });

  it("shows nothing but the refusal when the organization lacks Staff LINE", async () => {
    setQuery(staffLineRefs.status, {
      ok: false,
      requestId: "denied-1",
      denial: { code: "AUTHORIZATION_DENIED", requestId: "denied-1" },
    });
    await render(StaffLinePage({ params }), []);
    expect(screen.queryByTestId("staff-line-account")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByText(/denied-1/)).toBeVisible();
  });

  it("has no Back target when opened directly, like the other admin pages", async () => {
    setStatus(null);
    await render(StaffLinePage({ params }));
    expect(button("Back")).toBeDisabled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});

describe("Staff LINE linked people", () => {
  const people = [
    {
      bindingId: "binding-1",
      displayName: "Somchai",
      linkedAt: Date.UTC(2026, 11, 2),
      reachable: true,
    },
    {
      bindingId: "binding-2",
      displayName: "",
      linkedAt: Date.UTC(2026, 11, 3),
      reachable: false,
    },
  ];

  it("lists linked people and unlinks one after confirming", async () => {
    setStatus(ACTIVE);
    setQuery(staffLineRefs.linkedPeople, ok({ people, cursor: null }));
    const unlink = vi.fn(async () => ok({ unlinked: true }));
    registerTestMutation(staffLineRefs.unlinkMember, unlink);
    await render(StaffLinePage({ params }));
    fireEvent.click(screen.getByRole("tab", { name: "Linked people" }));
    const table = screen.getByTestId("staff-line-people");
    expect(within(table).getByText("Somchai")).toBeVisible();
    expect(within(table).getByText("Former member")).toBeVisible();
    expect(within(table).getByText("Blocked the account")).toBeVisible();

    fireEvent.click(
      within(table).getAllByRole("button", { name: "Unlink" })[0]!,
    );
    const dialog = screen.getByTestId("staff-line-unlink-dialog");
    expect(dialog).toHaveTextContent("Unlink Somchai?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Unlink" }));
    await waitFor(() =>
      expect(unlink).toHaveBeenCalledWith({ bindingId: "binding-1" }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("staff-line-unlink-dialog")).toBeNull(),
    );
  });

  it("offers no Unlink without Staff LINE Manage", async () => {
    setStatus(ACTIVE);
    setQuery(staffLineRefs.linkedPeople, ok({ people, cursor: null }));
    await render(StaffLinePage({ params }), ["staffLine.read"]);
    fireEvent.click(screen.getByRole("tab", { name: "Linked people" }));
    expect(screen.queryByRole("button", { name: "Unlink" })).toBeNull();
  });
});

describe("Staff LINE messages", () => {
  it("lists every message type and its wording, read-only, for a reader", async () => {
    setStatus(ACTIVE);
    await render(StaffLinePage({ params }), ["staffLine.read"]);
    fireEvent.click(screen.getByRole("tab", { name: "Messages" }));
    for (const group of ["linking", "answers", "changes", "limits"])
      expect(screen.getByTestId(`staff-line-messages-${group}`)).toBeVisible();
    expect(screen.getAllByTestId(/^staff-line-message-/)).toHaveLength(22);
    expect(
      screen.getByText(
        /The lock-screen preview always reads “Yongkit: new message”/,
      ),
    ).toBeVisible();
    const link = screen.getByTestId("staff-line-message-linkYourAccount");
    expect(within(link).getByText("Link your Yongkit account")).toBeVisible();
    expect(within(link).getByText("Link to Yongkit")).toBeVisible();
    const noAccess = screen.getByTestId("staff-line-message-noAccess");
    expect(
      within(noAccess).getByText("Your role doesn't include {topic} in chat."),
    ).toBeVisible();
    expect(
      within(screen.getByTestId("staff-line-message-cancelled")).getByText(
        "None",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows the Thai wording on the Thai page", () => {
    renderWithIntl(<MessagesTab />, {
      locale: "th",
      environment: configuredEnvironment,
      workspace: false,
    });
    expect(
      within(screen.getByTestId("staff-line-message-textOnly")).getByText(
        "ตอนนี้รับเฉพาะข้อความ",
      ),
    ).toBeVisible();
    expect(screen.getByText(/โยงกิจ: ข้อความใหม่/)).toBeVisible();
  });
});

describe("My LINE", () => {
  const base: StaffLineContext = {
    available: true,
    topics: ["myHr", "teamLeave"],
    memberName: "Somchai",
    roleNames: ["Supervisor"],
    status: "none",
    basicId: "@yongstaff",
  };
  const setContext = (value: StaffLineContext | null) =>
    setQuery(
      staffLineRefs.context,
      value === null
        ? {
            ok: false,
            requestId: "r",
            denial: { code: "AUTHORIZATION_DENIED", requestId: "r" },
          }
        : ok(value),
    );
  const renderMyLine = () => render(MyLinePage({ params }));

  it("shows how to link when not linked", async () => {
    setContext(base);
    await renderMyLine();
    const panel = screen.getByTestId("my-line-not-linked");
    expect(
      within(panel).getByRole("img", {
        name: "QR code to add @yongstaff as a friend",
      }),
    ).toBeVisible();
    expect(
      within(panel).getByRole("link", { name: "Add friend" }),
    ).toHaveAttribute("href", "https://line.me/R/ti/p/%40yongstaff");
    expect(panel).toHaveTextContent("Send any message, then tap Link.");
    expect(panel).toHaveTextContent("My leave and time");
  });

  it("shows the link and unlinks after confirming", async () => {
    setContext({
      ...base,
      status: "linked",
      linkedAt: Date.UTC(2026, 11, 5, 3),
      reachable: true,
    });
    const unlink = vi.fn(async () => ok({ unlinked: true }));
    registerTestMutation(staffLineRefs.unlink, unlink);
    await renderMyLine();
    const panel = screen.getByTestId("my-line-linked");
    expect(panel).toHaveTextContent("Linked");
    expect(panel).toHaveTextContent("Dec 5, 2026");
    expect(panel).toHaveTextContent("Team leave");

    fireEvent.click(within(panel).getByRole("button", { name: "Unlink" }));
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.queryByTestId("my-line-unlink-dialog")).toBeNull(),
    );
    expect(unlink).not.toHaveBeenCalled();

    fireEvent.click(within(panel).getByRole("button", { name: "Unlink" }));
    fireEvent.click(
      within(screen.getByTestId("my-line-unlink-dialog")).getByRole("button", {
        name: "Unlink",
      }),
    );
    await waitFor(() => expect(unlink).toHaveBeenCalledWith({}));
    await waitFor(() =>
      expect(screen.queryByTestId("my-line-unlink-dialog")).toBeNull(),
    );
  });

  it.each([
    ["without the entitlement", null],
    ["without a chat topic", { ...base, available: false, topics: [] }],
  ])("is hidden %s", async (_case, context) => {
    setContext(context as StaffLineContext | null);
    await renderMyLine();
    expect(screen.getByTestId("my-line-hidden")).toBeVisible();
    expect(screen.queryByTestId("my-line-not-linked")).toBeNull();
    expect(screen.queryByTestId("my-line-linked")).toBeNull();
  });
});

describe("Staff LINE agents", () => {
  const agent = (key: string, extra: Record<string, unknown> = {}) => ({
    key,
    enabled: false,
    provider: "openrouter",
    model: "openai/gpt-6-mini",
    budgetThb: 800,
    spentSatang: 0,
    costUsdNano: 0,
    state: "ok",
    warnedAt: null,
    reachedAt: null,
    ...extra,
  });
  const setAgents = (
    agents: ReturnType<typeof agent>[],
    rate: { usdThbRate: number; rateDate: string | null } = {
      usdThbRate: 33.58,
      rateDate: "2026-12-12",
    },
  ) =>
    setQuery(staffLineRefs.agents, ok({ month: "2026-12", ...rate, agents }));
  const openAgents = async (grants = MANAGE) => {
    setStatus(ACTIVE);
    await render(StaffLinePage({ params }), grants);
    fireEvent.click(screen.getByRole("tab", { name: "Agents" }));
  };

  it("lists the four agents with spend and the 80% and 100% notices", async () => {
    setAgents([
      agent("ownerBrief", { budgetThb: 1500, spentSatang: 42_000 }),
      agent("warehouse", { spentSatang: 65_500, state: "warning" }),
      agent("purchasing", { provider: "openai", model: "gpt-6-mini" }),
      agent("hr", { spentSatang: 80_000, state: "reached" }),
    ]);
    await openAgents();
    for (const key of ["ownerBrief", "warehouse", "purchasing", "hr"])
      expect(screen.getByTestId(`staff-line-agent-${key}`)).toBeVisible();
    expect(
      screen.getByTestId("staff-line-agent-spend-warehouse"),
    ).toHaveTextContent(/655.*800.*81%/);
    expect(
      screen.getByTestId("staff-line-agent-notice-warehouse"),
    ).toHaveTextContent("Warehouse has used 80% of its monthly budget");
    expect(screen.getByTestId("staff-line-agent-notice-hr")).toHaveTextContent(
      "HR reached its monthly budget",
    );
    expect(
      screen.queryByTestId("staff-line-agent-notice-ownerBrief"),
    ).toBeNull();
    expect(screen.getByTestId("staff-line-agents-rate")).toHaveTextContent(
      "Baht figures use 33.58 THB per US dollar, the daily rate of Dec 12, 2026.",
    );
  });

  it("names the fixed rate until a daily rate is fetched", async () => {
    setAgents([agent("warehouse")], { usdThbRate: 36, rateDate: null });
    await openAgents();
    expect(screen.getByTestId("staff-line-agents-rate")).toHaveTextContent(
      "Baht figures use the fixed 36 THB per US dollar until a daily rate is fetched.",
    );
  });

  it("turns an agent on and saves its model and budget", async () => {
    setAgents([agent("warehouse")]);
    const update = vi.fn(async () => ok({ saved: true }));
    registerTestMutation(staffLineRefs.updateAgent, update);
    await openAgents();
    const card = within(screen.getByTestId("staff-line-agent-warehouse"));
    fireEvent.click(card.getByLabelText("Agent on"));
    fireEvent.change(card.getByLabelText("Model"), {
      target: { value: " openai/gpt-6-luna " },
    });
    fireEvent.change(card.getByLabelText("Monthly budget (THB)"), {
      target: { value: "1200" },
    });
    fireEvent.click(card.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        key: "warehouse",
        enabled: true,
        provider: "openrouter",
        model: "openai/gpt-6-luna",
        budgetThb: 1200,
      }),
    );
  });

  it("shows the server's refusal", async () => {
    setAgents([agent("hr")]);
    registerTestMutation(staffLineRefs.updateAgent, async () =>
      ok({ saved: false, code: "BUDGET_INVALID" }),
    );
    await openAgents();
    const card = within(screen.getByTestId("staff-line-agent-hr"));
    fireEvent.change(card.getByLabelText("Monthly budget (THB)"), {
      target: { value: "2000000" },
    });
    fireEvent.click(card.getByRole("button", { name: "Save" }));
    expect(
      await card.findByText(
        "Enter a whole number of baht from 0 to 1,000,000.",
      ),
    ).toBeVisible();
  });

  it("is read-only without Staff LINE manage", async () => {
    setAgents([agent("purchasing")]);
    await openAgents(["staffLine.read"]);
    const card = within(screen.getByTestId("staff-line-agent-purchasing"));
    expect(card.getByLabelText("Agent on")).toBeDisabled();
    expect(card.getByLabelText("Model")).toBeDisabled();
    expect(card.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("shows the Thai labels", async () => {
    setStatus(ACTIVE);
    setAgents([agent("hr")]);
    renderWithIntl(
      <EffectiveGrantsProvider value={{ ready: true, grantedCodes: MANAGE }}>
        <NavigationGuardProvider>
          {await StaffLinePage({ params: Promise.resolve({ locale: "th" }) })}
        </NavigationGuardProvider>
      </EffectiveGrantsProvider>,
      { locale: "th", environment: configuredEnvironment, workspace: false },
    );
    fireEvent.click(screen.getByRole("tab", { name: "ผู้ช่วย" }));
    expect(screen.getByText("ฝ่ายบุคคล")).toBeVisible();
    expect(screen.getByLabelText("งบรายเดือน (บาท)")).toBeVisible();
    expect(screen.getByTestId("staff-line-agents-rate")).toHaveTextContent(
      "ยอดเงินบาทคิดที่ 33.58 บาทต่อดอลลาร์สหรัฐ ตามอัตราประจำวันที่",
    );
  });
});
