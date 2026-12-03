import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { trackAppHistory } from "@/lib/browser/appHistory";

const router = vi.hoisted(() => ({ back: vi.fn(), replace: vi.fn() }));
vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async () => (key: string) =>
    key === "storageLocations" ? "Locations" : "Storage layouts",
}));
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: () => vi.fn(),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => router,
}));
// The route header must be available even while the catalogue is loading.
vi.mock("@/features/storageLayouts/StorageBuildingCatalogue", () => ({
  StorageBuildingCatalogue: () => <p role="status">Loading buildings</p>,
}));
vi.mock("@/features/storageLayouts/StorageLocationCatalogue", () => ({
  StorageLocationsCatalogue: () => <p role="status">Loading locations</p>,
}));
import StorageLocationsPage from "@/app/[locale]/(desktop)/master-data/storage-layouts/locations/page";
import StorageLayoutsPage from "@/app/[locale]/(desktop)/master-data/storage-layouts/page";

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/master-data/storage-layouts?q=kept#list",
  );
});
it("the actual storage catalogue route is a direct-entry hub while buildings load", async () => {
  renderWithIntl(
    await StorageLayoutsPage({ params: Promise.resolve({ locale: "en" }) }),
    { locale: "en", workspace: false },
  );
  expect(
    screen.getByRole("heading", { name: "Storage layouts", level: 1 }),
  ).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Loading buildings");
  expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  expect(router.replace).not.toHaveBeenCalled();
});
it("the actual storage catalogue header restores its real caller locale query and hash", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/th/finished-goods?search=stock#origin",
  );
  const stop = trackAppHistory();
  try {
    window.history.pushState(
      {},
      "",
      "/en/master-data/storage-layouts?q=kept#list",
    );
    router.back.mockImplementation(() => window.history.back());
    renderWithIntl(
      await StorageLayoutsPage({ params: Promise.resolve({ locale: "en" }) }),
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
      ).toBe("/th/finished-goods?search=stock#origin"),
    );
    expect(router.replace).not.toHaveBeenCalled();
  } finally {
    stop();
  }
});

it("the Locations entry is a direct hub with no synthetic Back destination", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/master-data/storage-layouts/locations?keep=1#list",
  );
  renderWithIntl(
    await StorageLocationsPage({ params: Promise.resolve({ locale: "en" }) }),
    { locale: "en", workspace: false },
  );
  expect(
    screen.getByRole("heading", { name: "Locations", level: 1 }),
  ).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Loading locations");
  expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  expect(router.replace).not.toHaveBeenCalled();
});
