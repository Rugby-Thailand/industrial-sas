import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { trackAppHistory } from "@/lib/browser/appHistory";

const router = vi.hoisted(() => ({ back: vi.fn(), replace: vi.fn() }));
vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async () => (key: string) =>
    key === "title"
      ? "Purchasing"
      : key === "settings.title"
        ? "Purchasing settings"
        : key,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => router,
}));
// The route header must be available even while the queues load.
vi.mock("@/features/purchasing/PurchasingHub", () => ({
  PurchasingHub: () => <p role="status">Loading purchase requests</p>,
}));
vi.mock("@/features/purchasing/PurchasingSettings", () => ({
  PurchasingSettings: () => <p role="status">Loading settings</p>,
}));
import PurchasingPage from "@/app/[locale]/(desktop)/purchasing/page";
import PurchasingSettingsPage from "@/app/[locale]/(desktop)/purchasing/settings/page";

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/purchasing?view=approvals#queue",
  );
});

it("the actual Purchasing hub route is a direct-entry hub while requests load", async () => {
  renderWithIntl(
    await PurchasingPage({ params: Promise.resolve({ locale: "en" }) }),
    { locale: "en", workspace: false },
  );
  expect(
    screen.getByRole("heading", { name: "Purchasing", level: 1 }),
  ).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Loading purchase requests",
  );
  expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  expect(router.replace).not.toHaveBeenCalled();
});

it("the actual Purchasing hub header restores its real caller locale query and hash", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/th/master-data/customers?q=kept#origin",
  );
  const stop = trackAppHistory();
  try {
    window.history.pushState({}, "", "/en/purchasing?view=approvals#queue");
    router.back.mockImplementation(() => window.history.back());
    renderWithIntl(
      await PurchasingPage({ params: Promise.resolve({ locale: "en" }) }),
      { locale: "en", workspace: false },
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    });
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/th/master-data/customers?q=kept#origin"),
    );
    expect(router.replace).not.toHaveBeenCalled();
  } finally {
    stop();
  }
});

it("the actual Purchasing settings route falls back to the hub when opened directly", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/purchasing/settings?section=release#rules",
  );
  renderWithIntl(
    await PurchasingSettingsPage({ params: Promise.resolve({ locale: "en" }) }),
    { locale: "en", workspace: false },
  );
  expect(
    screen.getByRole("heading", { name: "Purchasing settings", level: 1 }),
  ).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Loading settings");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.replace).toHaveBeenCalledWith("/purchasing");
});

it("the actual Purchasing settings header restores its real caller locale query and hash", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/th/purchasing?view=orders#queue",
  );
  const stop = trackAppHistory();
  try {
    window.history.pushState({}, "", "/en/purchasing/settings#rules");
    router.back.mockImplementation(() => window.history.back());
    renderWithIntl(
      await PurchasingSettingsPage({
        params: Promise.resolve({ locale: "en" }),
      }),
      { locale: "en", workspace: false },
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    });
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/th/purchasing?view=orders#queue"),
    );
    expect(router.replace).not.toHaveBeenCalled();
  } finally {
    stop();
  }
});
