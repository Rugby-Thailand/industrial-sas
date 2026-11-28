import { messagesFor } from "@/i18n/messages";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { getFunctionName } from "convex/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BatchIntakeProgress as Progress } from "@/lib/convex/finishedGoodsApi";

const mocks = vi.hoisted(() => ({
  canManage: true,
  query: vi.fn<(name: string, args?: unknown) => unknown>(),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => {
  const actual = await importOriginal<typeof WorkspaceModule>();
  return {
    ...actual,
    useWorkspace: () => ({
      ...finishedGoodsWorkspace,
      navigationPermissions: mocks.canManage
        ? finishedGoodsWorkspace.navigationPermissions
        : ["masterData.storageLayout.read"],
    }),
  };
});
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    mocks.query(getFunctionName(ref), args),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    children,
    replace,
    ...props
  }: ComponentProps<"a"> & { replace?: boolean }) => (
    <a data-history={replace ? "replace" : "push"} {...props}>
      {children}
    </a>
  ),
}));

import {
  finishedGoodsWorkspace,
  querySuccess,
} from "@tests/fixtures/finished-goods-ui";
import { BatchIntakeProgress } from "./BatchIntakeProgress";

const sixUnits: Progress = {
  batchId: "batch-a",
  total: 6,
  row: 2,
  measured: 6,
  simplePacking: false,
  currentStored: true,
  stored: 2,
  next: {
    palletId: "pallet-c",
    code: "P-000003",
    status: "AWAITING_PLACEMENT",
    row: 3,
    needsDimensions: false,
  },
} as Progress;
function show(
  progress: Progress | null,
  locale = "th",
  replaceReceipt = false,
) {
  mocks.query.mockImplementation(() => querySuccess(progress));
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={messagesFor(locale)}
      timeZone="Asia/Bangkok"
    >
      <BatchIntakeProgress
        warehouseId="warehouse-a"
        palletId="pallet-b"
        storageFormat="PALLET"
        replaceReceipt={replaceReceipt}
      />
    </NextIntlClientProvider>,
  );
}
beforeEach(() => {
  mocks.canManage = true;
  mocks.query.mockReset();
});

describe("batch intake handoff", () => {
  it("shows จัดเก็บ 2/6 for a six-unit batch and continues with the next unit awaiting placement", () => {
    show(sixUnits);
    const region = screen.getByRole("region", { name: "ความคืบหน้าของชุด" });
    expect(region).toHaveTextContent("จัดเก็บ 2/6");
    expect(screen.getByText("จัดเก็บ 2/6").closest("li")).toHaveAttribute(
      "aria-current",
      "step",
    );
    expect(region.querySelectorAll("ol > li")).toHaveLength(5);
    expect(region).toHaveTextContent("วัดขนาด 6/6");
    expect(region).toHaveTextContent("พาเลทที่ 2 จาก 6 ในชุดนี้");
    expect(
      screen.getByRole("link", { name: "ต่อ: P-000003 · แถว 3" }),
    ).toHaveAttribute("href", "/finished-goods/pallets/pallet-c/storage");
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("batchIntakeProgress"),
      { warehouseId: "warehouse-a", palletId: "pallet-b" },
    );
  });

  it("routes a simple-packed next unit to package scanning and leaves out measurement", () => {
    show(
      {
        ...sixUnits,
        simplePacking: true,
        next: sixUnits.next,
      } as Progress,
      "en",
    );
    expect(screen.queryByText(/Measured|^Measure$/)).toBeNull();
    expect(
      screen.getByRole("link", { name: "Next: P-000003 · row 3" }),
    ).toHaveAttribute(
      "href",
      "/finished-goods/packages/scan?unitId=pallet-c&batchId=batch-a",
    );
  });

  it("replaces a completed scanner receipt when opening a fully stored batch", () => {
    show({ ...sixUnits, stored: 6, next: null }, "en", true);
    expect(
      screen.getByRole("link", { name: "Open preparation batch" }),
    ).toHaveAttribute("data-history", "replace");
  });

  it("links a completed batch back to its preparation batch and offers no next unit to read-only users", () => {
    const { unmount } = show(
      { ...sixUnits, stored: 6, next: null } as Progress,
      "en",
    );
    expect(screen.getByText("Stored 6/6")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open preparation batch" }),
    ).toHaveAttribute("href", "/finished-goods/batches/batch-a");
    unmount();
    mocks.canManage = false;
    show(sixUnits, "en");
    expect(screen.queryByRole("link", { name: /Next:/ })).toBeNull();
  });

  it("opens measurement for an incomplete measured-mode unit and keeps an active unit in its own flow", () => {
    const { unmount } = show(
      {
        ...sixUnits,
        next: { ...sixUnits.next!, needsDimensions: true },
      } as Progress,
      "en",
    );
    expect(
      screen.getByRole("link", { name: /Next: P-000003/ }),
    ).toHaveAttribute("href", "/finished-goods/pallets/pallet-c/measure");
    unmount();
    show({ ...sixUnits, currentStored: false } as Progress, "en");
    expect(screen.queryByRole("link", { name: /Next:/ })).toBeNull();
  });

  it("renders nothing outside a batch", () => {
    const { container } = show(null);
    expect(container).toBeEmptyDOMElement();
  });
});
