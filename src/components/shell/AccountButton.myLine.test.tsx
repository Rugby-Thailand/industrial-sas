import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  configuredEnvironment,
  renderWithIntl,
} from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  context: undefined as unknown,
  push: vi.fn(),
}));

vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({ isLoaded: true, user: { fullName: "Somchai" } }),
  useClerk: () => ({ openUserProfile: vi.fn(), signOut: vi.fn() }),
}));
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: () => state.context,
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: state.push, prefetch: vi.fn() }),
  // Like Next's Link: a plain click reports `onNavigate` before routing.
  Link: ({
    href,
    prefetch: _prefetch,
    onNavigate,
    ...props
  }: ComponentProps<"a"> & {
    prefetch?: boolean;
    onNavigate?: (event: { preventDefault: () => void }) => void;
  }) => (
    <a
      {...props}
      href={`/en${href ?? ""}`}
      onClick={(event) => {
        event.preventDefault();
        onNavigate?.({ preventDefault: () => undefined });
      }}
    />
  ),
}));

import { SidebarAccount } from "./AccountButton";

const context = (topics: string[]) => ({
  ok: true,
  requestId: "r",
  value: {
    available: true,
    topics,
    memberName: "Somchai",
    roleNames: [],
    roles: [],
    status: "none",
  },
});

beforeEach(() => {
  vi.stubEnv(
    "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
    "pk_test_Zm9vLWJhci0xMy5jbGVyay5hY2NvdW50cy5kZXYk",
  );
  window.history.replaceState({}, "", "/en/dashboard");
  state.push.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

const openMenu = async (onNavigate?: (href: string) => void) => {
  const user = userEvent.setup();
  renderWithIntl(<SidebarAccount collapsed={false} onNavigate={onNavigate} />, {
    locale: "en",
    environment: configuredEnvironment,
    workspace: false,
  });
  await user.click(
    screen.getByRole("button", { name: "Open account menu Somchai" }),
  );
  return user;
};

it("adds My LINE to the account menu with Staff LINE and a chat topic", async () => {
  state.context = context(["myHr"]);
  await openMenu();
  expect(screen.getByRole("link", { name: "My LINE" })).toHaveAttribute(
    "href",
    "/en/my-line",
  );
});

it.each([
  ["without the entitlement", { ok: false, requestId: "r", denial: {} }],
  ["without a chat topic", context([])],
])("leaves My LINE out %s", async (_case, outcome) => {
  state.context = outcome;
  await openMenu();
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.queryByRole("link", { name: "My LINE" })).toBeNull();
});

it("closes the menu and its history entry before routing to My LINE", async () => {
  state.context = context(["myHr"]);
  const user = await openMenu();

  await user.click(screen.getByRole("link", { name: "My LINE" }));

  await waitFor(() => expect(state.push).toHaveBeenCalledWith("/my-line"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(window.location.pathname + window.location.search).toBe(
    "/en/dashboard",
  );
});

it("hands My LINE to the mobile drawer, which consumes its own entry next", async () => {
  state.context = context(["myHr"]);
  const onNavigate = vi.fn();
  const user = await openMenu(onNavigate);

  await user.click(screen.getByRole("link", { name: "My LINE" }));

  await waitFor(() => expect(onNavigate).toHaveBeenCalledWith("/my-line"));
  expect(state.push).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});
