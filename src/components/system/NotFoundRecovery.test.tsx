import { act, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

const loads = vi.hoisted(() => ({ count: 0 }));
vi.mock("./NotFoundSearch", () => {
  loads.count += 1;
  return {
    NotFoundSearch: () => <button type="button">search stub</button>,
  };
});
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/no-such-page",
  Link: ({ href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));

describe("NotFoundRecovery", () => {
  it("loads the search stack only when an unknown address renders", async () => {
    // The locale not-found boundary ships this module with every locale
    // route; importing it must not pull in the global search.
    const { NotFoundRecovery } = await import("./NotFoundRecovery");
    expect(loads.count).toBe(0);

    renderWithIntl(<NotFoundRecovery />, { locale: "en", workspace: false });
    expect(screen.getByTestId("not-found-action")).toBeInTheDocument();
    await act(async () => {
      await import("./NotFoundSearch");
    });
    expect(loads.count).toBe(1);
    expect(
      await screen.findByRole("button", { name: "search stub" }),
    ).toBeInTheDocument();
  });
});
