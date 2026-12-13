import { screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  configuredEnvironment,
  renderWithIntl,
} from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({ context: undefined as unknown }));

vi.mock("@clerk/nextjs", () => {
  const UserButton = ({ children }: { children?: ReactNode }) => (
    <div>
      <button type="button">Account</button>
      {children}
    </div>
  );
  UserButton.MenuItems = ({ children }: { children: ReactNode }) => (
    <ul>{children}</ul>
  );
  UserButton.Link = ({ label, href }: { label: string; href: string }) => (
    <li>
      <a href={href}>{label}</a>
    </li>
  );
  return {
    useUser: () => ({ isLoaded: true, user: { fullName: "Somchai" } }),
    UserButton,
  };
});
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: () => state.context,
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
    status: "none",
  },
});

beforeEach(() => {
  vi.stubEnv(
    "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
    "pk_test_Zm9vLWJhci0xMy5jbGVyay5hY2NvdW50cy5kZXYk",
  );
});
afterEach(() => vi.unstubAllEnvs());

const render = () =>
  renderWithIntl(<SidebarAccount collapsed={false} />, {
    locale: "en",
    environment: configuredEnvironment,
    workspace: false,
  });

it("adds My LINE to the account menu with Staff LINE and a chat topic", () => {
  state.context = context(["myHr"]);
  render();
  expect(screen.getByRole("link", { name: "My LINE" })).toHaveAttribute(
    "href",
    "/en/my-line",
  );
});

it.each([
  ["without the entitlement", { ok: false, requestId: "r", denial: {} }],
  ["without a chat topic", context([])],
])("leaves My LINE out %s", (_case, outcome) => {
  state.context = outcome;
  render();
  expect(screen.queryByRole("link", { name: "My LINE" })).toBeNull();
});
