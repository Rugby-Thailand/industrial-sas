import { screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const router = vi.hoisted(() => ({ back: vi.fn(), replace: vi.fn() }));
vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async () => (key: string) =>
    key === "storageLocations" ? "Locations" : key,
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
vi.mock("@/features/storageLayouts/StorageLocationCatalogue", () => ({
  StorageLocationsCatalogue: () => <p role="status">Loading locations</p>,
}));
import StorageLocationsPage from "@/app/[locale]/(desktop)/master-data/storage-layouts/locations/page";

beforeEach(() => {
  vi.clearAllMocks();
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
