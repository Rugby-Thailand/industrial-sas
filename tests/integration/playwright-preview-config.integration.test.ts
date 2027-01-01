import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([3519, 3619])(
  "owns each workspace server and serves barcode fixtures on port %i",
  async (port) => {
    vi.stubEnv("CI", "");
    vi.stubEnv("BARCODE_PREVIEW_PORT", String(port));
    const { default: workspace } =
      await import("../../playwright.workspace.config");
    const servers = workspace.webServer;
    if (!Array.isArray(servers))
      throw new Error("Expected workspace preview servers");
    expect(
      servers.every((server) => server.reuseExistingServer === false),
    ).toBe(true);
    expect(
      servers.find((server) => server.url === `http://127.0.0.1:${port}`),
    ).toMatchObject({
      command: expect.stringContaining(`--port ${port} --strictPort`),
    });
    const { default: smoke } = await import("../../playwright.config");
    // The production build and the sticky bar's fixture page.
    expect([smoke.webServer].flat()).toMatchObject([
      { reuseExistingServer: false },
      { reuseExistingServer: false },
    ]);
  },
);
