import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceContextValue } from "@/components/providers/WorkspaceProvider";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { messagesFor } from "@/i18n/messages";

const state = vi.hoisted(
  (): {
    readiness: WorkspaceContextValue["readiness"];
    query: ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>;
  } => ({
    readiness: { kind: "LOADING" },
    query: vi.fn<(...args: unknown[]) => unknown>(),
  }),
);
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    readiness: state.readiness,
    permissionsReady: state.readiness.kind === "READY_TO_QUERY",
    navigationPermissions: ["masterData.storageLayout.read"],
    selectedWarehouseId:
      state.readiness.kind === "READY_TO_QUERY" ? "warehouse-a" : undefined,
    warehouses: [],
  }),
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ userId: "user-a", orgId: "org-a" }),
}));
vi.mock("convex/react", () => ({
  useQuery: (...args: unknown[]) => state.query(...args),
  useMutation: () => vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
import { StorageBuildingCatalogue } from "./StorageLayoutScreens";

beforeEach(() => {
  localStorage.clear();
  state.readiness = { kind: "LOADING" };
  state.query.mockReset().mockReturnValue({
    ok: true,
    value: { status: "ready", page: [], isDone: true, continueCursor: "" },
  });
});

describe("catalogue readiness frame", () => {
  it.each(["en", "th"] as const)(
    "keeps URL intent noninteractive and mounts no feature queries before readiness (%s)",
    async (locale) => {
      const text = messagesFor(locale).StorageLayouts;
      const intent = {
        view: "cards",
        search: "retained search",
        status: "DRAFT",
        building: "ALL",
        floor: "ALL",
      };
      window.history.replaceState(
        {},
        "",
        `/${locale}/master-data/storage-layouts?keep=yes&locations=${encodeURIComponent(JSON.stringify(intent))}#catalogue`,
      );
      const origin = window.location.href;
      const view = renderWithIntl(<StorageBuildingCatalogue />, {
        locale,
        workspace: false,
        preserveProviders: true,
      });
      const frame = screen.getByTestId("storage-catalogue-pending");
      expect(screen.getByTestId("panel-LOADING")).toBeVisible();
      const search = within(frame).getByRole("textbox", { name: text.search });
      expect(search).toBeDisabled();
      expect(search).toHaveValue(intent.search);
      const status = within(frame).getByRole("combobox", {
        name: text.statusFilter,
      });
      expect(status).toBeDisabled();
      expect(status).toHaveTextContent(text.draft);
      for (const button of within(frame).getAllByRole("button")) {
        expect(button).toBeDisabled();
        fireEvent.click(button);
      }
      fireEvent.click(status);
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(state.query).not.toHaveBeenCalled();
      expect(window.location.href).toBe(origin);
      state.readiness = { kind: "READY_TO_QUERY" };
      view.rerender(<StorageBuildingCatalogue />);
      await waitFor(() =>
        expect(screen.queryByTestId("storage-catalogue-pending")).toBeNull(),
      );
      expect(screen.getByRole("textbox", { name: text.search })).toHaveValue(
        intent.search,
      );
      expect(
        screen.getByRole("combobox", { name: text.statusFilter }),
      ).toHaveTextContent(text.draft);
      expect(state.query).toHaveBeenCalled();
      expect(new URL(window.location.href).searchParams.get("keep")).toBe(
        "yes",
      );
      expect(window.location.hash).toBe("#catalogue");
    },
  );

  it("preserves the selected locations view and does not expose warehouse IDs as building names", () => {
    window.history.replaceState(
      {},
      "",
      `/en/master-data/storage-layouts?locations=${encodeURIComponent(JSON.stringify({ view: "table", search: "rack", status: "ACTIVE", building: "opaque-building-id", floor: "2" }))}`,
    );
    renderWithIntl(<StorageBuildingCatalogue />, {
      locale: "en",
      workspace: false,
    });
    expect(
      screen.getByRole("button", { name: "All locations" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("textbox", { name: "Search locations" }),
    ).toHaveValue("rack");
    expect(screen.getByRole("textbox", { name: "Building" })).toHaveValue("");
    expect(screen.getByRole("textbox", { name: "Floor" })).toHaveValue(
      "Floor 2",
    );
    expect(screen.queryByText("opaque-building-id")).toBeNull();
    expect(state.query).not.toHaveBeenCalled();
  });

  it("keeps permission denial with QueryGate and mounts no pending frame or feature queries", () => {
    state.readiness = { kind: "DENIED", requestId: "denied-test" };
    renderWithIntl(<StorageBuildingCatalogue />, {
      locale: "en",
      workspace: false,
    });
    expect(screen.getByTestId("panel-DENIED")).toBeVisible();
    expect(screen.queryByTestId("storage-catalogue-pending")).toBeNull();
    expect(state.query).not.toHaveBeenCalled();
  });
});
