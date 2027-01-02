import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";
import CustomerLinePage from "@/app/[locale]/(desktop)/master-data/customers/line/page";
import CustomerLineSettingsPage from "@/app/[locale]/(desktop)/master-data/customers/line/settings/page";

const mocks = vi.hoisted(() => ({
  router: { back: vi.fn(), replace: vi.fn(), push: vi.fn() },
}));
vi.mock("next-intl/server", () => ({ setRequestLocale: vi.fn() }));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => mocks.router }));

const chats = "/master-data/customers/line";
const params = Promise.resolve({ locale: "en" });

beforeEach(() => {
  vi.clearAllMocks();
});

it.each([
  ["chats", chats, "/master-data/customers", CustomerLinePage],
  ["settings", `${chats}/settings`, chats, CustomerLineSettingsPage],
])(
  "goes back from the LINE %s opened directly to the page above it",
  async (_page, path, parent, Page) => {
    window.history.replaceState({ appNavigationIndex: 0 }, "", `/en${path}`);
    renderWithIntl(await Page({ params }), { locale: "en", workspace: false });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(mocks.router.replace).toHaveBeenCalledWith(parent);
  },
);
