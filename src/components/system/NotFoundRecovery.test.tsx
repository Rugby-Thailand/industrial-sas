import { act, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const loads = vi.hoisted(() => ({
  count: 0,
  authenticated: true,
}));
// The mocked module is cached across cases, so a load is counted when the
// boundary reads it.
vi.mock("./NotFoundSearch", () => ({
  get NotFoundSearch() {
    loads.count += 1;
    return function SearchStub() {
      return <button type="button">search stub</button>;
    };
  },
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({ authenticated: loads.authenticated }),
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/no-such-page",
  Link: ({ href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));

beforeEach(() => {
  vi.resetModules();
  loads.count = 0;
  loads.authenticated = true;
});

// Each case loads a fresh module graph (so a chunk can fail in one case),
// with the providers from that same graph.
async function load() {
  const { NotFoundRecovery } = await import("./NotFoundRecovery");
  const fixture = await import("@tests/fixtures/intl-render");
  return { NotFoundRecovery, ...fixture };
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("NotFoundRecovery", () => {
  it("loads the search stack only when an unknown address renders", async () => {
    // The locale not-found boundary ships this module with every locale
    // route; importing it must not pull in the global search.
    const { NotFoundRecovery, renderWithIntl, configuredEnvironment } =
      await load();
    expect(loads.count).toBe(0);

    renderWithIntl(<NotFoundRecovery />, {
      locale: "en",
      environment: configuredEnvironment,
      workspace: false,
    });
    expect(screen.getByTestId("not-found-action")).toBeInTheDocument();
    await settle();
    expect(loads.count).toBe(1);
    expect(
      await screen.findByRole("button", { name: "search stub" }),
    ).toBeInTheDocument();
  });

  it.each([
    ["a signed-out visitor", true, false],
    ["an unconfigured app", false, true],
  ])("never loads search for %s", async (_case, configured, authenticated) => {
    loads.authenticated = authenticated;
    const { NotFoundRecovery, renderWithIntl, configuredEnvironment } =
      await load();
    renderWithIntl(<NotFoundRecovery />, {
      locale: "en",
      workspace: false,
      ...(configured ? { environment: configuredEnvironment } : {}),
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(loads.count).toBe(0);
    expect(screen.getByTestId("not-found-action")).toBeVisible();
  });

  it("keeps the public recovery links when the search chunk fails to load", async () => {
    // A deployed chunk that is gone: the dynamic import itself rejects.
    vi.doMock("./NotFoundSearch", () => {
      loads.count += 1;
      throw new Error("Loading chunk NotFoundSearch failed (404)");
    });
    const { NotFoundRecovery, renderWithIntl, configuredEnvironment } =
      await load();
    renderWithIntl(<NotFoundRecovery />, {
      locale: "en",
      environment: configuredEnvironment,
      workspace: false,
    });
    await settle();
    expect(loads.count).toBe(1);
    expect(screen.getByTestId("not-found-action")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "search stub" }),
    ).not.toBeInTheDocument();
  });
});
