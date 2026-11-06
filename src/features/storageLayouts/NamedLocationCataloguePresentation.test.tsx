import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { messagesFor } from "@/i18n/messages";
import { clearCursorPositions } from "@/hooks/useCursorPagination";
import { NamedLocationCatalogue } from "./NamedLocationCatalogue";

const state = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("convex/react", () => ({
  useQuery: (...args: unknown[]) => state.query(...args),
  useMutation: () => vi.fn(),
}));
vi.mock("@/hooks/useCan", () => ({ useCan: () => false }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
const empty = {
  ok: true,
  requestId: "test",
  value: { status: "ready", page: [], isDone: true, continueCursor: "" },
};
const criteria = {
  warehouseId: "warehouse-a",
  search: "",
  status: "ALL",
  building: "ALL",
  floor: "ALL",
};
beforeEach(() => {
  clearCursorPositions();
  window.history.replaceState(
    {},
    "",
    "/en/master-data/storage-layouts?keep=yes#catalogue",
  );
  state.query.mockReset().mockReturnValue(empty);
});

describe("registered catalogue result presentation", () => {
  it.each(["th", "en"] as const)(
    "keeps first-use guidance and announces only settled filtered emptiness (%s)",
    (locale) => {
      const text = messagesFor(locale);
      const view = renderWithIntl(<NamedLocationCatalogue {...criteria} />, {
        locale,
        workspace: false,
        preserveProviders: true,
      });
      const region = screen.getByRole("region", {
        name: text.JobScan.registeredLocations,
      });
      expect(
        within(region).getByText(text.StorageLayouts.layoutActions.named.empty),
      ).toBeVisible();
      expect(
        within(region).queryByText(text.JobScan.noRegisteredLocations),
      ).toBeNull();
      const origin = window.location.href,
        entries = window.history.length;
      const filtered = () => (
        <NamedLocationCatalogue {...criteria} search="no-match" />
      );
      view.rerender(filtered());
      expect(
        within(region)
          .getByText(text.JobScan.noRegisteredLocations)
          .closest('p[role="status"]'),
      ).toBeVisible();
      expect(
        within(region).queryByText(
          text.StorageLayouts.layoutActions.named.empty,
        ),
      ).toBeNull();
      expect(state.query).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ search: "no-match", pageSize: 20 }),
      );
      state.query.mockReturnValue(undefined);
      view.rerender(filtered());
      expect(within(region).getByTestId("panel-LOADING")).toBeVisible();
      expect(
        within(region).queryByText(text.JobScan.noRegisteredLocations),
      ).toBeNull();
      state.query.mockReturnValue({
        ok: true,
        requestId: "test",
        value: { status: "scanning", scanCursor: "scan-next" },
      });
      view.rerender(filtered());
      expect(
        within(region).getByText(text.JobScan.checkingLocation),
      ).toBeVisible();
      expect(
        within(region).queryByText(text.JobScan.noRegisteredLocations),
      ).toBeNull();
      state.query.mockReturnValue(empty);
      view.rerender(filtered());
      expect(
        within(region).getByText(text.JobScan.noRegisteredLocations),
      ).toBeVisible();
      expect(
        within(region).queryByText(text.JobScan.checkingLocation),
      ).toBeNull();
      expect(window.location.href).toBe(origin);
      expect(window.history.length).toBe(entries);
    },
  );

  it.each([
    ["status", "DRAFT", "th"],
    ["status", "DRAFT", "en"],
    ["building", "building-a", "th"],
    ["building", "building-a", "en"],
    ["floor", "2", "th"],
    ["floor", "2", "en"],
  ] as const)(
    "announces filtered registered-location emptiness for %s without first-use guidance (%s, %s)",
    (key, value, locale) => {
      const text = messagesFor(locale);
      renderWithIntl(
        <NamedLocationCatalogue {...criteria} {...{ [key]: value }} />,
        { locale, workspace: false },
      );
      const region = screen.getByRole("region", {
        name: text.JobScan.registeredLocations,
      });
      expect(
        within(region)
          .getByText(text.JobScan.noRegisteredLocations)
          .closest('p[role="status"]'),
      ).toBeVisible();
      expect(
        within(region).queryByText(
          text.StorageLayouts.layoutActions.named.empty,
        ),
      ).toBeNull();
      expect(within(region).queryByRole("navigation")).toBeNull();
    },
  );

  it.each(["th", "en"] as const)(
    "preserves named-location paging and automatic empty-final-page recovery (%s)",
    async (locale) => {
      const text = messagesFor(locale).JobScan;
      state.query.mockReturnValue({
        ...empty,
        value: { ...empty.value, isDone: false, continueCursor: "next-page" },
      });
      const view = renderWithIntl(
        <NamedLocationCatalogue {...criteria} search="filtered" />,
        { locale, workspace: false, preserveProviders: true },
      );
      const pager = () =>
        screen.getByRole("navigation", {
          name: text.registeredLocationPagination,
        });
      fireEvent.click(
        within(pager()).getByRole("button", {
          name: locale === "th" ? "หน้าถัดไป" : "Next page",
        }),
      );
      expect(state.query).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          search: "filtered",
          cursor: "next-page",
          pageSize: 20,
        }),
      );
      expect(
        within(pager()).getByRole("button", {
          name: locale === "th" ? "หน้าก่อนหน้า" : "Previous page",
        }),
      ).toBeEnabled();
      state.query.mockReturnValue(empty);
      view.rerender(<NamedLocationCatalogue {...criteria} search="filtered" />);
      await waitFor(() =>
        expect(
          screen.queryByRole("navigation", {
            name: text.registeredLocationPagination,
          }),
        ).toBeNull(),
      );
      expect(screen.getByText(text.noRegisteredLocations)).toBeVisible();
    },
  );
});
