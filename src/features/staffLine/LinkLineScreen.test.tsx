import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { chooseOption } from "@tests/fixtures/select-control";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { NextIntlClientProvider } from "next-intl";
import {
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import LinkPage from "@/app/[locale]/(line)/line/link/page";
import LineLayout from "@/app/[locale]/(line)/layout";
import type * as RouteMessagesModule from "@/i18n/RouteMessages";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import {
  staffLineRefs,
  type StaffLineContext,
} from "@/lib/convex/staffLineApi";

import { messagesFor } from "@/i18n/messages";

import { LinkLineScreen } from "./LinkLineScreen";
import { OpenInBrowser } from "./OpenInBrowser";
import {
  externalBrowserHref,
  isLineInAppBrowser,
  lineBrowser,
} from "./staffLineShared";

type Ref = Parameters<typeof getFunctionName>[0];
const mocks = vi.hoisted(() => ({
  context: undefined as unknown,
  contextArgs: [] as unknown[],
  orgId: "org_a" as string | null,
  organizations: [] as { id: string; name: string }[],
  setActive: vi.fn(async () => undefined),
  access: "APP" as string,
  headers: new Headers(),
  redirect: vi.fn((href: string) => {
    throw new Error(`REDIRECT ${href}`);
  }),
}));

vi.mock("next-intl/server", () => ({ setRequestLocale: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => mocks.headers }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/lib/auth/appAccess", () => ({
  readAppAccess: async () => mocks.access,
}));
vi.mock("@/i18n/RouteMessages", () => ({
  RouteMessages: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ orgId: mocks.orgId }),
  useOrganizationList: () => ({
    setActive: mocks.setActive,
    userMemberships: {
      data: mocks.organizations.map((organization) => ({ organization })),
    },
  }),
}));
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useQuery: (ref: Ref, args: unknown) => {
    if (args === "skip") return undefined;
    expect(getFunctionName(ref)).toBe("staffLine/self:context");
    mocks.contextArgs.push(args);
    return mocks.context;
  },
}));

const REF = "AbCdEfGhIjKlMnOpQrStUv";
const LINE_URL =
  "https://access.line.me/dialog/bot/accountLink?linkToken=t&nonce=n";
const base: StaffLineContext = {
  available: true,
  topics: ["myHr"],
  memberName: "Somchai Jaidee",
  roleNames: ["HR Officer", "Night clerks"],
  roles: [
    { key: "HR_OFFICER", name: "HR Officer", seeded: true },
    { key: "custom_1", name: "Night clerks", seeded: false },
  ],
  status: "none",
  basicId: "@yongstaff",
  link: { ok: true, organizationName: "Siam Industrial", replacesOther: false },
};
const ok = <T,>(value: T) => ({ ok: true, requestId: "r", value });
const ORG_A = { id: "org_a", name: "Siam Industrial" };
const ORG_B = { id: "org_b", name: "Bang Pu Works" };

async function renderPage(ref = REF) {
  return renderWithIntl(
    <NavigationGuardProvider>
      {await LinkPage({
        params: Promise.resolve({ locale: "en" }),
        searchParams: Promise.resolve({ ref }),
      })}
    </NavigationGuardProvider>,
    { locale: "en" },
  );
}
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  mocks.context = ok(base);
  mocks.contextArgs = [];
  mocks.orgId = "org_a";
  mocks.organizations = [ORG_A];
  mocks.setActive.mockClear();
  mocks.redirect.mockClear();
  mocks.access = "APP";
  mocks.headers = new Headers();
  vi.spyOn(lineBrowser, "replace").mockImplementation(() => undefined);
  vi.spyOn(lineBrowser, "close").mockImplementation(() => undefined);
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    `/en/line/link?ref=${REF}`,
  );
});

afterEach(() => vi.restoreAllMocks());

describe("LINE link page", () => {
  it("shows who is linking, where, and what happens to chat text", async () => {
    await renderPage();
    expect(mocks.contextArgs.at(-1)).toEqual({ link: REF });
    const preview = screen.getByTestId("line-link-preview");
    expect(preview).toHaveTextContent("Somchai Jaidee");
    expect(preview).toHaveTextContent("HR officer, Night clerks");
    expect(preview).toHaveTextContent("Siam Industrial");
    expect(preview).toHaveTextContent(
      "Chat text is kept 30 days and sent to the AI provider to answer.",
    );
    expect(button("Link")).toBeVisible();
    expect(button("Cancel")).toBeVisible();
  });

  it.each([
    ["th", "เจ้าหน้าที่บุคคล, Night clerks"],
    ["en", "HR officer, Night clerks"],
  ] as const)(
    "names the roles in the reader's language, with the texts of this route (%s)",
    async (locale, roles) => {
      const { pickRouteScopeMessages } = await vi.importActual<
        typeof RouteMessagesModule
      >("@/i18n/RouteMessages");
      render(
        <NextIntlClientProvider
          locale={locale}
          messages={pickRouteScopeMessages(messagesFor(locale), "(line)")}
          onError={(error) => {
            throw error;
          }}
        >
          <LinkLineScreen linkRef={REF} />
        </NextIntlClientProvider>,
      );
      expect(screen.getByTestId("line-link-preview")).toHaveTextContent(roles);
    },
  );

  it("links and leaves for LINE without leaving a Back step to the used link", async () => {
    const confirm = vi.fn(async () => ok({ ok: true, redirectUrl: LINE_URL }));
    registerTestMutation(staffLineRefs.confirmLink, confirm);
    const depth = window.history.length;
    await renderPage();
    // Opened from LINE directly: there is no app page to go back to.
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    fireEvent.click(button("Link"));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith({ link: REF }));
    await waitFor(() =>
      expect(lineBrowser.replace).toHaveBeenCalledWith(LINE_URL),
    );
    expect(screen.getByText("Returning to LINE…")).toBeVisible();
    expect(window.history.length).toBe(depth);
  });

  it("asks before replacing another LINE, echoing the consent it showed", async () => {
    mocks.context = ok({
      ...base,
      link: {
        ok: true,
        organizationName: "Siam Industrial",
        replacesOther: true,
        replacementRef: "consent-1",
      },
    });
    const confirm = vi.fn(async () => ok({ ok: true, redirectUrl: LINE_URL }));
    registerTestMutation(staffLineRefs.confirmLink, confirm);
    await renderPage();
    expect(screen.getByTestId("line-link-replace")).toHaveTextContent(
      "Your account is linked to another LINE",
    );
    expect(screen.queryByRole("button", { name: "Link" })).toBeNull();
    fireEvent.click(button("Use this LINE instead"));
    await waitFor(() =>
      expect(confirm).toHaveBeenCalledWith({
        link: REF,
        replace: true,
        replacementRef: "consent-1",
      }),
    );
  });

  it("says an expired or used link expired", async () => {
    mocks.context = ok({ ...base, link: { ok: false } });
    await renderPage();
    expect(screen.getByTestId("line-link-expired")).toHaveTextContent(
      "This link expired",
    );
    expect(screen.getByTestId("line-link-expired")).toHaveTextContent(
      "Send any message in LINE for a new one.",
    );
    expect(screen.queryByRole("button", { name: "Link" })).toBeNull();
  });

  it("goes back to the staff chat in LINE from an expired link", async () => {
    mocks.context = ok({ ...base, link: { ok: false } });
    await renderPage();
    fireEvent.click(
      within(screen.getByTestId("line-link-expired")).getByRole("button", {
        name: "Back to LINE",
      }),
    );
    expect(lineBrowser.replace).toHaveBeenCalledWith(
      "https://line.me/R/oaMessage/%40yongstaff",
    );
  });

  it("closes the page from an expired link when the staff account is gone", async () => {
    mocks.context = ok({ ...base, basicId: undefined, link: { ok: false } });
    await renderPage();
    fireEvent.click(button("Back to LINE"));
    expect(lineBrowser.close).toHaveBeenCalled();
    expect(lineBrowser.replace).not.toHaveBeenCalled();
    expect(
      screen.getByText("Not linked. You can close this page."),
    ).toBeVisible();
  });

  it("shows the expired message when the link lapses while confirming", async () => {
    registerTestMutation(staffLineRefs.confirmLink, async () =>
      ok({ ok: false, code: "LINK_UNAVAILABLE" }),
    );
    await renderPage();
    fireEvent.click(button("Link"));
    expect(await screen.findByTestId("line-link-expired")).toBeVisible();
    expect(lineBrowser.replace).not.toHaveBeenCalled();
  });

  it("suggests switching organization when the link is not for the active one", async () => {
    mocks.organizations = [ORG_A, ORG_B];
    mocks.context = ok({ ...base, link: { ok: false } });
    await renderPage();
    expect(
      screen.getByTestId("line-link-wrong-organization"),
    ).toHaveTextContent("This link isn't for Siam Industrial");
    expect(screen.queryByTestId("line-link-expired")).toBeNull();
    chooseOption("Organization", "Bang Pu Works");
    await waitFor(() =>
      expect(mocks.setActive).toHaveBeenCalledWith({ organization: "org_b" }),
    );
  });

  it("asks for an organization when none is active", async () => {
    mocks.orgId = null;
    mocks.organizations = [ORG_A, ORG_B];
    await renderPage();
    expect(
      screen.getAllByText("Choose your organization to continue.")[0],
    ).toBeVisible();
    expect(mocks.contextArgs).toEqual([]);
    chooseOption("Organization", "Siam Industrial");
    await waitFor(() =>
      expect(mocks.setActive).toHaveBeenCalledWith({ organization: "org_a" }),
    );
  });

  it("explains when the person has no chat topic in this organization", async () => {
    mocks.context = ok({ ...base, available: false, topics: [] });
    await renderPage();
    expect(screen.getByTestId("line-link-no-topics")).toHaveTextContent(
      "Nothing to ask in Siam Industrial",
    );
  });

  it("Cancel closes the page or says it can be closed, linking nothing", async () => {
    const confirm = vi.fn();
    registerTestMutation(staffLineRefs.confirmLink, confirm);
    const depth = window.history.length;
    await renderPage();
    fireEvent.click(button("Cancel"));
    expect(lineBrowser.close).toHaveBeenCalled();
    expect(
      screen.getByText("Not linked. You can close this page."),
    ).toBeVisible();
    expect(confirm).not.toHaveBeenCalled();
    expect(window.history.length).toBe(depth);
    expect(window.location.pathname).toBe("/en/line/link");
  });
});

describe("LINE in-app browser", () => {
  const path = `/en/line/link?ref=${REF}`;
  const layout = () =>
    LineLayout({
      children: <p>Link page</p>,
      params: Promise.resolve({ locale: "en" }),
    });
  /** The element inside the layout's `<main>`. */
  const content = (tree: ReactNode): ReactElement => {
    if (!isValidElement<{ children: ReactNode }>(tree)) throw Error("tree");
    const main = tree.props.children;
    if (!isValidElement<{ children: ReactElement }>(main)) throw Error("main");
    return main.props.children;
  };

  it("recognizes LINE's browser and builds the external-browser URL", () => {
    expect(
      isLineInAppBrowser(
        "Mozilla/5.0 (iPhone) AppleWebKit/605 Mobile/15E148 Safari Line/14.3.0",
      ),
    ).toBe(true);
    expect(isLineInAppBrowser("Mozilla/5.0 (iPhone) Safari/604.1")).toBe(false);
    expect(externalBrowserHref(path)).toBe(
      `/en/line/link?ref=${REF}&openExternalBrowser=1`,
    );
  });

  it("offers Open in your browser instead of sign-in inside LINE", async () => {
    mocks.access = "SIGN_IN";
    mocks.headers = new Headers({
      "x-planner-return-path": path,
      "user-agent": "Mozilla/5.0 (Linux; Android 14) Line/14.3.0",
    });
    const shown = content(await layout());
    expect(shown.type).toBe(OpenInBrowser);
    renderWithIntl(shown, { locale: "en" });
    expect(
      screen.getByRole("link", { name: "Open in your browser" }),
    ).toHaveAttribute("href", `${path}&openExternalBrowser=1`);
    expect(
      within(screen.getByTestId("line-open-in-browser")).getByRole("link", {
        name: "Sign in here instead",
      }),
    ).toHaveAttribute(
      "href",
      `/en/sign-in?returnTo=${encodeURIComponent(path)}`,
    );
  });

  it("sends other signed-out browsers to sign-in and back", async () => {
    mocks.access = "SIGN_IN";
    mocks.headers = new Headers({ "x-planner-return-path": path });
    await expect(layout()).rejects.toThrow(
      `REDIRECT /en/sign-in?returnTo=${encodeURIComponent(path)}`,
    );
  });

  it("renders the page for a signed-in person, with or without an organization", async () => {
    for (const access of ["APP", "ORGANIZATION_REQUIRED"]) {
      mocks.access = access;
      const shown = content(await layout());
      expect((shown.props as { children: unknown }).children).toBe("Link page");
    }
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
