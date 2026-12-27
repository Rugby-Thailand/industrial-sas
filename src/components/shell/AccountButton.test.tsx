import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  configuredEnvironment,
  renderWithIntl,
} from "@tests/fixtures/intl-render";

type ClerkUser = {
  readonly id?: string;
  readonly fullName: string | null;
  readonly primaryEmailAddress: { readonly emailAddress: string } | null;
  readonly hasImage?: boolean;
  readonly imageUrl?: string;
};

const clerk = vi.hoisted(() => ({
  isLoaded: true,
  user: null as ClerkUser | null,
  openUserProfile: vi.fn(),
  /** What Clerk's client says and does: it still has one session. */
  client: {
    signedInSessions: [{}] as readonly object[],
    removeSessions: vi.fn<() => Promise<unknown>>(),
  },
  /** Where the page goes once everything of this person is off the phone. */
  leave: vi.fn(() => "#signed-out"),
  prepareClerkUi: vi.fn(),
}));

vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({ isLoaded: clerk.isLoaded, user: clerk.user }),
  useClerk: () => ({
    openUserProfile: clerk.openUserProfile,
    client: clerk.client,
    buildAfterSignOutUrl: clerk.leave,
  }),
}));
vi.mock("@/components/providers/IdentityProvider", () => ({
  usePrepareClerkUi: () => clerk.prepareClerkUi,
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: () => ({ ok: false, requestId: "r", denial: {} }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { SidebarAccount } from "./AccountButton";

const KEY = "pk_test_Zm9vLWJhci0xMy5jbGVyay5hY2NvdW50cy5kZXYk";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", KEY);
  window.history.replaceState({}, "", "/th/dashboard");
  clerk.isLoaded = true;
  clerk.user = {
    fullName: "Local Tester",
    primaryEmailAddress: { emailAddress: "tester@example.com" },
  };
  clerk.openUserProfile.mockClear();
  clerk.leave.mockClear();
  clerk.client.signedInSessions = [{}];
  clerk.client.removeSessions.mockReset().mockImplementation(async () => {
    clerk.client.signedInSessions = [];
  });
  clerk.prepareClerkUi.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const render = (collapsed = false) =>
  renderWithIntl(<SidebarAccount collapsed={collapsed} />, {
    environment: configuredEnvironment,
    workspace: false,
  });

const trigger = () =>
  screen.getByRole("button", { name: "เปิดเมนูบัญชี Local Tester" });

describe("sidebar account footer", () => {
  it("names the signed-in person on the one control that opens the account menu", () => {
    render();

    const name = screen.getByTestId("sidebar-account-name");
    expect(name).toHaveTextContent("Local Tester");
    expect(name).toHaveClass("truncate", "text-sm", "font-medium");
    expect(name).toHaveAttribute("title", "Local Tester");
    expect(screen.getAllByRole("button")).toEqual([trigger()]);
  });

  it("makes the whole full-width row the menu's touch target, with its own focus ring", () => {
    render();

    const row = screen.getByTestId("sidebar-account");
    expect(row).toBe(trigger());
    expect(row).toContainElement(screen.getByTestId("sidebar-account-name"));
    expect(row).toHaveClass("min-h-touch", "w-full", "focus-visible:ring-2");
  });

  it("falls back to the primary email address when the account has no name", () => {
    clerk.user = {
      fullName: null,
      primaryEmailAddress: { emailAddress: "tester@example.com" },
    };
    render();

    expect(screen.getByTestId("sidebar-account-name")).toHaveTextContent(
      "tester@example.com",
    );
  });

  it("holds the name's place while the account loads, under the localized label alone", () => {
    clerk.isLoaded = false;
    clerk.user = null;
    render();

    expect(screen.getByTestId("sidebar-account-loading")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.queryByTestId("sidebar-account-name")).toBeNull();
    expect(screen.getByRole("button")).toHaveAccessibleName("เปิดเมนูบัญชี");
  });

  it("keeps the name for screen readers on the icon rail", () => {
    render(true);

    expect(screen.getByTestId("sidebar-account-name")).toHaveClass("sr-only");
  });

  it("shows an uploaded photo as decoration, and no image request without one", () => {
    const { unmount } = render();
    expect(screen.queryByTestId("account-photo")).toBeNull();
    unmount();

    clerk.user = {
      fullName: "Local Tester",
      primaryEmailAddress: { emailAddress: "tester@example.com" },
      hasImage: true,
      imageUrl: "https://img.clerk.com/photo",
    };
    render();

    const photo = screen.getByTestId("account-photo");
    expect(photo).toHaveAttribute("src", "https://img.clerk.com/photo");
    expect(photo).toHaveAttribute("alt", "");
    expect(screen.queryByRole("img")).toBeNull();
    expect(trigger()).toHaveAccessibleName("เปิดเมนูบัญชี Local Tester");
  });

  it("renders nothing without a configured identity provider", () => {
    const { container } = renderWithIntl(<SidebarAccount collapsed={false} />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe("account menu", () => {
  it("warms Clerk's translations on intent, before the menu is opened", async () => {
    const user = userEvent.setup();
    render();

    await user.hover(trigger());

    expect(clerk.prepareClerkUi).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists the person, Manage account and Sign out in the page language", async () => {
    const user = userEvent.setup();
    render();

    await user.click(trigger());

    const menu = screen.getByRole("dialog", { name: "Local Tester" });
    expect(menu).toHaveAccessibleDescription("tester@example.com");
    expect(
      within(menu).getByRole("button", { name: "จัดการบัญชี" }),
    ).toBeVisible();
    expect(
      within(menu).getByRole("button", { name: "ออกจากระบบ" }),
    ).toBeVisible();
    expect(
      within(menu).getByRole("button", { name: "ปิดเมนูบัญชี" }),
    ).toBeVisible();
    expect(clerk.prepareClerkUi).toHaveBeenCalled();
  });

  it("closes the menu and its history entry before opening Clerk's profile", async () => {
    const user = userEvent.setup();
    render();
    await user.click(trigger());
    expect(window.location.search).not.toBe("");

    await user.click(screen.getByRole("button", { name: "จัดการบัญชี" }));

    await waitFor(() => expect(clerk.openUserProfile).toHaveBeenCalledOnce());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.pathname + window.location.search).toBe(
      "/th/dashboard",
    );
  });

  it("waits for the mobile drawer to release focus before opening the profile", async () => {
    const user = userEvent.setup();
    const afterDrawerClose = vi.fn<(action: () => void) => void>();
    renderWithIntl(
      <SidebarAccount collapsed={false} afterDrawerClose={afterDrawerClose} />,
      {
        environment: configuredEnvironment,
        workspace: false,
      },
    );
    await user.click(trigger());
    await user.click(screen.getByRole("button", { name: "จัดการบัญชี" }));
    await waitFor(() => expect(afterDrawerClose).toHaveBeenCalledOnce());
    expect(clerk.openUserProfile).not.toHaveBeenCalled();
    afterDrawerClose.mock.calls[0]![0]();
    expect(clerk.openUserProfile).toHaveBeenCalledOnce();
  });

  it("lets a user cancel sign-out to keep an unsaved draft", async () => {
    const user = userEvent.setup();
    const discard = vi.fn();
    function Draft() {
      useNavigationDraft({ dirty: true, pending: false, discard });
      return null;
    }
    renderWithIntl(
      <NavigationGuardProvider>
        <Draft />
        <SidebarAccount collapsed={false} />
      </NavigationGuardProvider>,
      { environment: configuredEnvironment, workspace: false, locale: "en" },
    );
    await user.click(screen.getByTestId("sidebar-account"));
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await user.click(
      await screen.findByRole("button", { name: "Keep editing" }),
    );
    expect(discard).not.toHaveBeenCalled();
    expect(clerk.client.removeSessions).not.toHaveBeenCalled();
  });

  it("signs out from the menu", async () => {
    const user = userEvent.setup();
    render();
    await user.click(trigger());

    await user.click(screen.getByRole("button", { name: "ออกจากระบบ" }));

    await waitFor(() => expect(window.location.hash).toBe("#signed-out"));
    expect(clerk.client.removeSessions).toHaveBeenCalledOnce();
    expect(clerk.openUserProfile).not.toHaveBeenCalled();
  });

  it("removes this person's unsaved job-scan drafts once Clerk has signed out and before the page leaves, and nobody else's", async () => {
    const user = userEvent.setup();
    clerk.user = { ...clerk.user!, id: "user_a" };
    localStorage.setItem("fg-job-scan-draft:user_a:org:wh-1", "{}");
    localStorage.setItem("fg-job-scan-draft:user_a:org:wh-2", "{}");
    localStorage.setItem("fg-job-scan-draft:user_ab:org:wh-1", "{}");
    const drafts = () =>
      Object.keys(localStorage).filter((key) =>
        key.startsWith("fg-job-scan-draft:"),
      );
    const seen: [string, number][] = [];
    clerk.client.removeSessions.mockImplementation(async () => {
      seen.push(["ends", drafts().length]);
      clerk.client.signedInSessions = [];
    });
    clerk.leave.mockImplementationOnce(() => {
      seen.push(["leaves", drafts().length]);
      return "#signed-out";
    });
    render();
    await user.click(trigger());
    await user.click(screen.getByRole("button", { name: "ออกจากระบบ" }));

    await waitFor(() => expect(window.location.hash).toBe("#signed-out"));
    expect(seen).toEqual([
      ["ends", 3],
      ["leaves", 1],
    ]);
    expect(drafts()).toEqual(["fg-job-scan-draft:user_ab:org:wh-1"]);
    localStorage.clear();
  });

  it("closes on Back without leaving the page, and returns focus to the row", async () => {
    const user = userEvent.setup();
    render();
    await user.click(trigger());
    expect(screen.getByRole("dialog")).toBeVisible();

    act(() => window.history.back());

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.pathname).toBe("/th/dashboard");
    await waitFor(() => expect(trigger()).toHaveFocus());
    expect(clerk.openUserProfile).not.toHaveBeenCalled();
    expect(clerk.client.removeSessions).not.toHaveBeenCalled();
  });
});
