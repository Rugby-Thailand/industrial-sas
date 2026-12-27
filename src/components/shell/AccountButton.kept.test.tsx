/** Signing out while scans wait on this phone. */
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  configuredEnvironment,
  renderWithIntl,
} from "@tests/fixtures/intl-render";

const clerk = vi.hoisted(() => ({ signOut: vi.fn(() => Promise.resolve()) }));
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    isLoaded: true,
    user: { id: "user-nok", fullName: "Nok", primaryEmailAddress: null },
  }),
  useClerk: () => ({ openUserProfile: vi.fn(), signOut: clerk.signOut }),
}));
vi.mock("@/components/providers/IdentityProvider", () => ({
  usePrepareClerkUi: () => () => {},
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("@/hooks/useMyLine", () => ({ useMyLine: () => false }));

import {
  ConnectionStallContext,
  type ConnectionStall,
} from "@/components/system/connectionStall";
import { ScanOwnerContext } from "@/components/system/keptScans";
import {
  addScan,
  changeScan,
  countScansOf,
  listScans,
  removeScan,
  type ScanOwner,
} from "@/lib/browser/scanOutbox";

import { SidebarAccount } from "./AccountButton";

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
const show = async (stall: ConnectionStall = null) => {
  renderWithIntl(
    <ConnectionStallContext value={stall}>
      <ScanOwnerContext value={NOK}>
        <SidebarAccount collapsed={false} />
      </ScanOwnerContext>
    </ConnectionStallContext>,
    { environment: configuredEnvironment, workspace: false, locale: "en" },
  );
  await tap(/^Open account menu/);
  await tap("Sign out");
};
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
  clerk.signOut.mockClear();
});
afterEach(() => void vi.unstubAllEnvs());

it("asks nothing when nothing of this person waits", async () => {
  keep({ ...NOK, userId: "user-dao" });
  await show();
  await waitFor(() => expect(clerk.signOut).toHaveBeenCalledOnce());
  // What somebody else scanned stays for them.
  expect(countScansOf("user-dao")).toBe(1);
});

it("sends them first, and then signs out by itself", async () => {
  keep();
  const old = keep();
  changeScan(NOK, old.id, { at: 0 });
  await show();
  expect(
    screen.getByRole("heading", { name: "2 scans are not sent yet" }),
  ).toHaveFocus();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Signing out throws them away.",
  );
  await tap("Send now, then sign out");
  expect(clerk.signOut).not.toHaveBeenCalled();
  // Somebody said so, also of the old one.
  expect(listScans(NOK).every(({ sendOld }) => sendOld)).toBe(true);
  await arrive();
  await waitFor(() => expect(clerk.signOut).toHaveBeenCalledOnce());
});

it("stays", async () => {
  keep();
  await show();
  await tap("Stay");
  expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(clerk.signOut).not.toHaveBeenCalled();
  expect(listScans(NOK)).toHaveLength(1);
});

it("throws them away when somebody says so", async () => {
  keep();
  keep({ ...NOK, organizationId: "org-b" });
  await show();
  await tap("Sign out and throw away");
  await waitFor(() => expect(clerk.signOut).toHaveBeenCalledOnce());
  expect(countScansOf(NOK.userId)).toBe(0);
});

it("cannot send without a signal, and says so", async () => {
  keep();
  await show("dropped");
  expect(screen.getByRole("status")).toHaveTextContent(
    "No signal. They can be sent when it is back.",
  );
  expect(
    screen.getByRole("button", { name: "Send now, then sign out" }),
  ).toBeDisabled();
  expect(screen.getByRole("button", { name: "Stay" })).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Sign out and throw away" }),
  ).toBeEnabled();
});

it("stops when one of them needs an answer", async () => {
  const scan = keep();
  await show();
  await tap("Send now, then sign out");
  await act(async () => void changeScan(NOK, scan.id, { stopped: "ON_HOLD" }));
  expect(screen.getByRole("status")).toHaveTextContent(
    "One needs an answer first, on its page.",
  );
  expect(clerk.signOut).not.toHaveBeenCalled();
});

it("asks nothing more when they go out while it asks", async () => {
  keep();
  await show();
  await arrive();
  expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(clerk.signOut).not.toHaveBeenCalled();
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
  expect(clerk.signOut).not.toHaveBeenCalled();
});
