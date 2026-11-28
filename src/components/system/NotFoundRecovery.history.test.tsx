import { act, fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { appHistoryIndex } from "@/lib/browser/appHistory";
import {
  configuredEnvironment,
  renderWithIntl,
} from "@tests/fixtures/intl-render";
import { NotFoundRecovery } from "./NotFoundRecovery";

// The search chunk is still on its way when the reader leaves.
vi.mock("./NotFoundSearch", () => new Promise(() => {}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({ authenticated: true }),
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/no-such-page",
  // The router's push of the start page, as Next performs it.
  Link: ({ href, ...props }: React.ComponentProps<"a">) => (
    <a
      href={href}
      {...props}
      onClick={(event) => {
        event.preventDefault();
        window.history.pushState({}, "", String(href));
      }}
    />
  ),
}));

it("records app depth for the start page link taken before search loads", async () => {
  window.history.replaceState(null, "", "/en/no-such-page");
  renderWithIntl(<NotFoundRecovery />, {
    locale: "en",
    environment: configuredEnvironment,
    workspace: false,
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(screen.queryByTestId("not-found-search")).not.toBeInTheDocument();
  const start = appHistoryIndex() ?? 0;

  fireEvent.click(screen.getByTestId("not-found-action"));

  // Home's header Back reads this depth to offer the way back.
  expect(appHistoryIndex()).toBe(start + 1);
});
