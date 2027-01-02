import { screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { CustomerLineEntry } from "./CustomerLineEntry";

const mocks = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  args: new Map<string, unknown>(),
}));
vi.mock("convex/react", () => ({
  useQuery: (
    reference: Parameters<typeof getFunctionName>[0],
    args: unknown,
  ) => {
    const name = getFunctionName(reference);
    mocks.args.set(name, args);
    return args === "skip" ? undefined : mocks.queries.get(name);
  },
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));

const COUNT = "customerLine/chats:counts";
const render = (customerId?: string) =>
  renderWithIntl(
    <CustomerLineEntry {...(customerId ? { customerId } : {})} />,
    { locale: "en", workspace: false },
  );

beforeEach(() => {
  mocks.queries.clear();
  mocks.args.clear();
  mocks.queries.set("customerLine/connection:viewer", {
    ok: true,
    value: { canRead: true },
  });
  mocks.queries.set(COUNT, {
    ok: true,
    value: {
      needsYou: { count: 99, more: true },
      followUp: { count: 1, more: false },
    },
  });
});

it("badges a customer's LINE button with its bounded count of waiting chats", () => {
  render("cust-7");
  const link = screen.getByTestId("customer-line-entry");
  expect(link).toHaveAttribute(
    "href",
    "/master-data/customers/line?customerId=cust-7",
  );
  expect(link).toHaveTextContent("LINE99+");
  expect(link).toHaveAccessibleName(/^LINE\s*Needs reply · 99\+$/);
  expect(mocks.args.get(COUNT)).toEqual({ customerId: "cust-7" });
});

it("shows no count without a customer or when nobody waits", () => {
  const list = render();
  expect(screen.getByTestId("customer-line-entry")).toHaveTextContent(/^LINE$/);
  expect(mocks.args.get(COUNT)).toBe("skip");
  list.unmount();

  mocks.queries.set(COUNT, {
    ok: true,
    value: {
      needsYou: { count: 0, more: false },
      followUp: { count: 1, more: false },
    },
  });
  render("cust-7");
  expect(screen.getByTestId("customer-line-entry")).toHaveTextContent(/^LINE$/);
});

it("stays hidden and reads nothing without LINE read access", () => {
  mocks.queries.set("customerLine/connection:viewer", {
    ok: true,
    value: { canRead: false },
  });
  render("cust-7");
  expect(screen.queryByTestId("customer-line-entry")).toBeNull();
  expect(mocks.args.get(COUNT)).toBe("skip");
});
