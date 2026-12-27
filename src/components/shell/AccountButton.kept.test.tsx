/** Signing out while scans wait on this phone. */
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  configuredEnvironment,
  renderWithIntl,
} from "@tests/fixtures/intl-render";

const clerk = vi.hoisted(() => ({
  signedInSessions: [] as readonly { readonly id: string }[],
  removeSessions: vi.fn<() => Promise<unknown>>(),
}));
/** Where the page goes once Clerk has signed out and the phone is empty. */
const leave = vi.hoisted(() => vi.fn(() => "#signed-out"));
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    isLoaded: true,
    user: { id: "user-nok", fullName: "Nok", primaryEmailAddress: null },
  }),
  useClerk: () => ({
    openUserProfile: vi.fn(),
    client: clerk,
    buildAfterSignOutUrl: leave,
  }),
}));
vi.mock("@/components/providers/IdentityProvider", () => ({
  usePrepareClerkUi: () => () => {},
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => window.location.pathname,
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("@/hooks/useMyLine", () => ({ useMyLine: () => false }));

import {
  ConnectionStallContext,
  type ConnectionStall,
} from "@/components/system/connectionStall";
import { ScanOwnerContext } from "@/components/system/keptScans";
import { isEndedSession } from "@/lib/browser/endedSessions";
import {
  addScan,
  changeScan,
  countScansOf,
  listScans,
  removeScan,
  type ScanOwner,
} from "@/lib/browser/scanOutbox";

import { SidebarAccount } from "./AccountButton";
import { ConnectionNotice } from "./ConnectionNotice";
import {
  SIGN_OUT_LIMIT_MS,
  SIGN_OUT_SAYS_MS,
  useSignOutNotice,
} from "./signOut";
import { useKeptNotice } from "./useKeptNotice";

const NOK: ScanOwner = { organizationId: "org-a", userId: "user-nok" };
const keep = (owner = NOK) =>
  addScan(owner, {
    warehouseId: "warehouse-1",
    kind: "put",
    requestId: crypto.randomUUID(),
    content: {},
    kept: true,
    tried: false,
  })!;
/** The strip as the shell has it. */
function Strip() {
  const kept = useKeptNotice();
  const failed = useSignOutNotice("page");
  return <ConnectionNotice focusFallbackId="page" instead={failed ?? kept} />;
}
const show = async (stall: ConnectionStall = null) => {
  renderWithIntl(
    <ConnectionStallContext value={stall}>
      <ScanOwnerContext value={NOK}>
        <Strip />
        <SidebarAccount collapsed={false} />
        <main id="page" tabIndex={-1} />
      </ScanOwnerContext>
    </ConnectionStallContext>,
    { environment: configuredEnvironment, workspace: false, locale: "en" },
  );
  await tap(/^Open account menu/);
  await tap("Sign out");
};
const question = () => within(screen.getByRole("dialog")).getByRole("status");
const strip = () => screen.queryByTestId("connection-notice");
const tap = (name: string | RegExp) =>
  userEvent.click(screen.getByRole("button", { name }));
/** What the app does with them, wherever it does it. */
const arrive = () =>
  act(async () => listScans(NOK).forEach((scan) => removeScan(NOK, scan)));

beforeEach(() => {
  vi.stubEnv(
    "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
    "pk_test_Zm9vLWJhci0xMy5jbGVyay5hY2NvdW50cy5kZXYk",
  );
  window.localStorage.clear();
  window.history.replaceState({}, "", "/en/dashboard");
  leave.mockClear();
  clerk.signedInSessions = [{ id: "session-of-nok" }];
  clerk.removeSessions.mockReset().mockImplementation(async () => {
    clerk.signedInSessions = [];
  });
});
afterEach(() => void vi.unstubAllEnvs());

it("asks nothing when nothing of this person waits", async () => {
  keep({ ...NOK, userId: "user-dao" });
  await show();
  await waitFor(() => expect(leave).toHaveBeenCalledOnce());
  // The other tabs find out, and nothing is said about it here.
  expect(isEndedSession("session-of-nok")).toBe(true);
  expect(strip()).toBeNull();
  // What somebody else scanned stays for them.
  expect(countScansOf("user-dao")).toBe(1);
});

it("sends them first, and then signs out by itself", async () => {
  keep();
  const old = keep();
  changeScan(NOK, old, { at: 0 });
  await show();
  expect(
    screen.getByRole("heading", { name: "2 scans are not sent yet" }),
  ).toHaveFocus();
  expect(question()).toHaveTextContent("Signing out throws them away.");
  await tap("Send now, then sign out");
  expect(clerk.removeSessions).not.toHaveBeenCalled();
  // Somebody said so, also of the old one.
  expect(listScans(NOK).every(({ sendOld }) => sendOld)).toBe(true);
  await arrive();
  await waitFor(() => expect(leave).toHaveBeenCalledOnce());
});

it("stays", async () => {
  keep();
  await show();
  await tap("Stay");
  expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(clerk.removeSessions).not.toHaveBeenCalled();
  expect(listScans(NOK)).toHaveLength(1);
});

it("throws them away when somebody says so", async () => {
  keep();
  keep({ ...NOK, organizationId: "org-b" });
  await show();
  await tap("Sign out and throw away");
  await waitFor(() => expect(leave).toHaveBeenCalledOnce());
  expect(countScansOf(NOK.userId)).toBe(0);
});

it("cannot sign out without a signal, and says so", async () => {
  keep();
  await show("dropped");
  expect(question()).toHaveTextContent(
    "No signal. Sending and signing out need one.",
  );
  expect(
    screen.getByRole("button", { name: "Send now, then sign out" }),
  ).toBeDisabled();
  expect(screen.getByRole("button", { name: "Stay" })).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Sign out and throw away" }),
  ).toBeDisabled();
});

it("stops when one of them needs an answer", async () => {
  const scan = keep();
  await show();
  await tap("Send now, then sign out");
  await act(async () => void changeScan(NOK, scan, { stopped: "ON_HOLD" }));
  expect(question()).toHaveTextContent(
    "One needs an answer first, on its page.",
  );
  expect(clerk.removeSessions).not.toHaveBeenCalled();
});

it("asks nothing more when they go out while it asks", async () => {
  keep();
  await show();
  await arrive();
  expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(clerk.removeSessions).not.toHaveBeenCalled();
});

it("does not wait for scans of another organization", async () => {
  keep();
  keep({ ...NOK, organizationId: "org-b" });
  await show();
  await tap("Send now, then sign out");
  await arrive();
  expect(
    screen.getByRole("heading", { name: "1 scan is not sent yet" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Send now, then sign out" }),
  ).toBeEnabled();
  expect(clerk.removeSessions).not.toHaveBeenCalled();
});

describe("when signing out does not work", () => {
  const FAILED = "Signing out did not work. Nothing was thrown away.";
  const nothing = () => new Promise<never>(() => {});
  const throwAway = async () => {
    keep();
    keep({ ...NOK, organizationId: "org-b" });
    localStorage.setItem("fg-job-scan-draft:user-nok:org-a:wh-1", "{}");
    await show();
    await tap("Sign out and throw away");
  };
  const allThere = () => {
    expect(countScansOf(NOK.userId)).toBe(2);
    expect(localStorage.getItem("fg-job-scan-draft:user-nok:org-a:wh-1")).toBe(
      "{}",
    );
    expect(leave).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  };

  it.each([
    ["Clerk says that it failed", () => Promise.reject(new Error("503"))],
    // Offline, Clerk answers as if nothing had been asked.
    ["the phone is offline", () => Promise.resolve(null)],
  ])("keeps everything and says so when %s", async (_why, answer) => {
    clerk.removeSessions.mockImplementation(answer);
    await throwAway();
    await waitFor(() => expect(strip()).toHaveTextContent(FAILED));
    allThere();
    expect(isEndedSession("session-of-nok")).toBe(false);
  });

  it("does not wait for ever for an answer, and keeps what it said when one comes after all", async () => {
    let answer = () => {};
    clerk.removeSessions.mockImplementation(async () => {
      await new Promise<void>((resolve) => (answer = resolve));
      clerk.signedInSessions = [];
    });
    const timers = vi.spyOn(window, "setTimeout");
    await throwAway();
    await waitFor(() => expect(clerk.removeSessions).toHaveBeenCalledOnce());
    expect(strip()).not.toHaveTextContent(FAILED);
    // The test itself waits for a second at times as well.
    const after = (limit: number, input: unknown) => {
      const calls = timers.mock.calls as readonly (readonly unknown[])[];
      const [then, , ...given] = calls.find(
        ([, ms, what]) => ms === limit && what === input,
      )!;
      act(() => (then as (...all: unknown[]) => void)(...given));
    };
    // Somebody who waits sees what the phone is doing.
    expect(strip()).not.toHaveTextContent("Signing out");
    after(SIGN_OUT_SAYS_MS, "busy");
    expect(strip()).toHaveTextContent(/^Signing out$/);
    after(SIGN_OUT_LIMIT_MS, false);
    await waitFor(() => expect(strip()).toHaveTextContent(FAILED));
    await act(async () => answer());
    allThere();
    // It has ended after all, so the other tabs are told.
    expect(isEndedSession("session-of-nok")).toBe(true);
    timers.mockRestore();
  });

  it("goes with the next try, which clears everything", async () => {
    clerk.removeSessions.mockImplementationOnce(() => Promise.reject());
    await throwAway();
    await waitFor(() => expect(strip()).toHaveTextContent(FAILED));
    await tap(/^Open account menu/);
    await tap("Sign out");
    await tap("Sign out and throw away");
    await waitFor(() => expect(leave).toHaveBeenCalledOnce());
    expect(countScansOf(NOK.userId)).toBe(0);
    expect(strip()).toBeNull();
  });

  it("is said until somebody closes it", async () => {
    clerk.removeSessions.mockImplementation(nothing);
    clerk.removeSessions.mockImplementationOnce(() => Promise.reject());
    await throwAway();
    await waitFor(() => expect(strip()).toHaveTextContent(FAILED));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(strip()).toHaveTextContent("Sending 1 kept scan");
    expect(document.getElementById("page")).toHaveFocus();
  });
});
