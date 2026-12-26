import { screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  query: vi.fn(),
  permissions: [] as string[],
  client: {} as { query?: unknown },
}));
vi.mock("convex/react", () => ({ useConvex: () => state.client }));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrCan: (code: string) => state.permissions.includes(code),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: React.ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
import { NoticeWaiting } from "./NoticeWaiting";

const answer = (value: unknown) => ({ ok: true, requestId: "q", value });
const notice = { id: "x/y", title: "Fire drill" };

beforeEach(() => {
  state.permissions = ["hr.announcements.manage"];
  state.query = vi.fn();
  // A new client each time: its shared answers must not cross tests.
  state.client = {
    query: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
      Promise.resolve(state.query(getFunctionName(ref), args)),
  };
});

it("tells the notice manager who is left and opens their names", async () => {
  state.query.mockReturnValue(
    answer({ ok: true, notice, total: 46, confirmed: 34 }),
  );
  renderWithIntl(<NoticeWaiting />, { locale: "en" });
  const row = await screen.findByRole("link", { name: /Fire drill/ });
  expect(row).toHaveTextContent("12 people have not confirmed");
  expect(row).toHaveAttribute(
    "href",
    "/hr/announcements?notice=x%2Fy&waiting=1",
  );
  expect(state.query).toHaveBeenCalledExactlyOnceWith(
    "hr/announcements:progress",
    {},
  );
});

it.each([
  ["no pinned notice", { ok: true, notice: null }],
  ["everybody confirmed", { ok: true, notice, total: 46, confirmed: 46 }],
  ["a refusal", { ok: false, code: "ANNOUNCEMENT_AUDIENCE_LIMIT" }],
])("adds no row for %s", async (_label, value) => {
  state.query.mockReturnValue(answer(value));
  const { container } = renderWithIntl(<NoticeWaiting />, { locale: "en" });
  await waitFor(() => expect(state.query).toHaveBeenCalledOnce());
  await Promise.resolve();
  expect(screen.queryByRole("link")).toBeNull();
  expect(container.querySelector("ul")).toBeNull();
});

it("asks nothing for an employee", () => {
  state.permissions = ["hr.self.access"];
  renderWithIntl(<NoticeWaiting />, { locale: "en" });
  expect(state.query).not.toHaveBeenCalled();
});
