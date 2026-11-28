import type { ComponentProps } from "react";
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  renderWithIntl,
  testEnvironment,
} from "../../../tests/fixtures/intl-render";

import { WorkspaceAccessBoundary } from "./WorkspaceAccessBoundary";

const boundaryMocks = vi.hoisted(() => ({
  pathname: "/en/master-data/storage-layouts",
  failed: false,
  record: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => boundaryMocks.pathname,
}));
vi.mock("./ObservabilityProvider", () => ({
  useObservability: () => ({ record: boundaryMocks.record }),
}));
vi.mock("./WorkspaceProvider", () => ({
  useWorkspace: () => ({
    selectedWarehouseId: "warehouse-a",
    failed: boundaryMocks.failed,
  }),
}));

function DeniedWorkspace(): never {
  throw new Error("USER_UNKNOWN");
}

beforeEach(() => {
  boundaryMocks.pathname = "/en/master-data/storage-layouts";
  boundaryMocks.failed = false;
  boundaryMocks.record.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("WorkspaceAccessBoundary", () => {
  it.each([
    [
      "en",
      false,
      "Something went wrong",
      "The read did not complete.",
      "Try again",
    ],
    [
      "en",
      true,
      "Something went wrong",
      "The read did not complete.",
      "Try again",
    ],
    ["th", false, "เกิดข้อผิดพลาด", "อ่านข้อมูลไม่สำเร็จ", "ลองใหม่"],
    ["th", true, "เกิดข้อผิดพลาด", "อ่านข้อมูลไม่สำเร็จ", "ลองใหม่"],
  ] as const)(
    "shows one %s heading and a retryable explanation (workspace failed=%s)",
    (locale, failed, title, hint, retry) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      boundaryMocks.failed = failed;

      renderWithIntl(
        <WorkspaceAccessBoundary>
          <DeniedWorkspace />
        </WorkspaceAccessBoundary>,
        { locale, environment: testEnvironment, workspace: false },
      );

      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
      expect(
        screen.getByRole("heading", { level: 1, name: title }),
      ).toBeVisible();
      expect(screen.getAllByText(title, { exact: true })).toHaveLength(1);
      const notice = screen.getByTestId("workspace-query-error");
      const alert = screen.getByRole("alert");
      const retryButton = screen.getByRole("button", { name: retry });
      expect(notice).toContainElement(alert);
      expect(alert).toHaveTextContent(hint);
      expect(alert).not.toContainElement(retryButton);
      expect(retryButton).toBeVisible();
    },
  );

  it.each(["/en/master-data/customers/c1/edit", "/th/master-data/customers"])(
    "keeps the organization-record page %s mounted when the warehouse read fails",
    (pathname) => {
      boundaryMocks.failed = true;
      boundaryMocks.pathname = pathname;
      renderWithIntl(
        <WorkspaceAccessBoundary>
          <p>Customer editor</p>
        </WorkspaceAccessBoundary>,
        { locale: "en", environment: testEnvironment, workspace: false },
      );
      expect(screen.getByText("Customer editor")).toBeVisible();
      expect(screen.queryByTestId("workspace-query-error")).toBeNull();
    },
  );

  it("keeps Home mounted while the separate warehouse query fails", () => {
    boundaryMocks.pathname = "/th/dashboard";
    const home = () => (
      <WorkspaceAccessBoundary>
        <span>Open shortcut draft</span>
      </WorkspaceAccessBoundary>
    );
    const view = renderWithIntl(home(), {
      workspace: false,
      preserveProviders: true,
    });
    const shortcutDraft = screen.getByText("Open shortcut draft");

    boundaryMocks.failed = true;
    view.rerender(home());

    expect(screen.getByText("Open shortcut draft")).toBe(shortcutDraft);
    expect(screen.queryByTestId("workspace-query-error")).toBeNull();
  });

  it("still replaces a warehouse page when the warehouse read fails", () => {
    boundaryMocks.failed = true;
    boundaryMocks.pathname = "/en/master-data/storage-layouts";
    renderWithIntl(
      <WorkspaceAccessBoundary>
        <p>Storage page</p>
      </WorkspaceAccessBoundary>,
      { locale: "en", environment: testEnvironment, workspace: false },
    );
    expect(screen.queryByText("Storage page")).toBeNull();
    expect(screen.getByTestId("workspace-query-error")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Go to start page" }),
    ).toHaveAttribute("href", "/dashboard");
  });

  it.each(["/en/ai-usage", "/th/hr/leave", "/en/setup"])(
    "keeps independently authorized content mounted on %s during a warehouse read failure",
    (pathname) => {
      boundaryMocks.pathname = pathname;
      boundaryMocks.failed = true;
      renderWithIntl(
        <WorkspaceAccessBoundary>
          <span>Independent content</span>
        </WorkspaceAccessBoundary>,
        { workspace: false },
      );
      expect(screen.getByText("Independent content")).toBeVisible();
    },
  );

  it("reports failures and resets when the warehouse route changes", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let shouldThrow = true;
    function Screen() {
      if (shouldThrow) throw new Error("query failed");
      return <span>recovered</span>;
    }

    const view = renderWithIntl(
      <WorkspaceAccessBoundary>
        <Screen />
      </WorkspaceAccessBoundary>,
      { environment: testEnvironment, workspace: false },
    );

    expect(boundaryMocks.record).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "workspace.query.failed",
        severity: "error",
        dimensions: expect.objectContaining({
          route: "en.master-data.storage-layouts",
        }),
      }),
    );

    shouldThrow = false;
    boundaryMocks.pathname = "/en/finished-goods";
    view.rerender(
      <WorkspaceAccessBoundary>
        <Screen />
      </WorkspaceAccessBoundary>,
    );
    expect(screen.getByText("recovered")).toBeVisible();
  });
});

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
  useRouter: () => ({ back: vi.fn(), push: vi.fn() }),
}));
