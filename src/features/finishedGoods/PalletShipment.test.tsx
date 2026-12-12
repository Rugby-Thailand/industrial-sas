import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as ClerkModule from "@clerk/nextjs";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { getFunctionName } from "convex/server";
import { axe } from "jest-axe";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { fgRefs, type PalletDetail } from "@/lib/convex/finishedGoodsApi";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  finishedGoodPlacement,
  finishedGoodsWorkspace,
  querySuccess,
  reservedPalletDetail,
  writeFailure,
  writeSuccess,
} from "@tests/fixtures/finished-goods-ui";
import { PalletScreen } from "./PalletScreens";

const mocks = vi.hoisted(() => ({
  canManage: true,
  detail: null as PalletDetail | null,
  ship: vi.fn<(args: unknown) => Promise<unknown>>(),
}));
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args !== "skip" && getFunctionName(ref).endsWith(":getPallet")
      ? querySuccess(mocks.detail)
      : undefined,
}));
vi.mock("@clerk/nextjs", async (importOriginal) => ({
  ...(await importOriginal<typeof ClerkModule>()),
  useAuth: () => ({ isLoaded: true, userId: "user-a" }),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceModule>()),
  useWorkspace: () => ({
    ...finishedGoodsWorkspace,
    navigationPermissions: mocks.canManage
      ? finishedGoodsWorkspace.navigationPermissions
      : ["masterData.storageLayout.read"],
  }),
}));
vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).workspaceGrantsModule(
    original,
  ),
);
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (warehouseId: string) => ReactNode }) =>
    children("warehouse-a"),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock("./MoveHistory", () => ({ MoveHistory: () => null }));

const stored: PalletDetail = {
  ...reservedPalletDetail,
  pallet: { ...reservedPalletDetail.pallet, status: "STORED" },
  placement: { ...finishedGoodPlacement, status: "STORED" },
};
const page = () => (
  <NavigationGuardProvider>
    <PalletScreen palletId="pallet-a" />
  </NavigationGuardProvider>
);
const render = () =>
  renderWithIntl(page(), {
    finishedGoodsWorkflow: "pallet",
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
const shipOut = () => screen.queryByRole("button", { name: "Ship out" });
const review = () =>
  screen.getByRole("dialog", { name: "Ship out pallet P-001?" });

async function nativeBack() {
  await act(async () => {
    window.history.back();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
}

beforeEach(() => {
  registerTestMutation(fgRefs.shipPallet, mocks.ship);
  vi.clearAllMocks();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/en/finished-goods/pallets/pallet-a");
  mocks.canManage = true;
  mocks.detail = stored;
  mocks.ship.mockResolvedValue(writeSuccess("pallet-a"));
});

it("ships the reviewed pallet and replaces the retired pallet with its receipt", async () => {
  const user = userEvent.setup();
  let finish!: () => void;
  mocks.ship.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(writeSuccess("pallet-a"));
      }),
  );
  const view = render();
  await user.click(shipOut()!);
  const dialog = review();
  expect(await axe(dialog)).toHaveNoViolations();
  expect(dialog).toHaveTextContent(
    "500 pieces leave stock. The pallet is retired and its storage space is freed. This cannot be undone.",
  );
  expect(dialog).toHaveTextContent("Frees FG-1");
  await user.click(
    within(dialog).getByRole("button", { name: "Ship out pallet" }),
  );
  expect(mocks.ship).toHaveBeenCalledWith({
    warehouseId: "warehouse-a",
    palletId: "pallet-a",
    expectedUpdatedAt: 1000,
    requestId: expect.any(String),
  });
  // The commit retires the pallet, so the detail query drops it before the
  // receipt arrives: that is not a missing record.
  mocks.detail = null;
  view.rerender(page());
  expect(screen.queryByText("This record is unavailable")).toBeNull();
  await act(async () => finish());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    await screen.findByRole("heading", { name: "Pallet shipped out" }),
  ).toBeVisible();
  expect(screen.getByText("P-001 · 500 pieces left stock.")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Product and batches" }),
  ).toHaveAttribute("href", "/finished-goods/products/product-a");
  expect(screen.queryByText("This record is unavailable")).toBeNull();
  expect(mocks.ship).toHaveBeenCalledOnce();
});

it("closes an unsent review on Back without shipping", async () => {
  const stop = trackAppHistory();
  const user = userEvent.setup();
  const view = render();
  try {
    await user.click(shipOut()!);
    expect(review()).toBeVisible();
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.pathname).toBe(
      "/en/finished-goods/pallets/pallet-a",
    );
    expect(shipOut()).toBeVisible();
    expect(mocks.ship).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    stop();
  }
});

it("keeps a pending shipment through native Back, then consumes it on success", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods?origin=kept#units",
  );
  const stop = trackAppHistory();
  window.history.pushState({}, "", "/en/finished-goods/pallets/pallet-a#qr");
  const user = userEvent.setup();
  let finish!: () => void;
  mocks.ship.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(writeSuccess("pallet-a"));
      }),
  );
  const view = render();
  try {
    await user.click(shipOut()!);
    await user.click(
      within(review()).getByRole("button", { name: "Ship out pallet" }),
    );
    expect(
      within(review()).getByRole("button", { name: "Shipping out…" }),
    ).toBeDisabled();
    expect(
      within(review()).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    await nativeBack();
    expect(review()).toBeVisible();
    const keep = screen.queryByRole("button", { name: "Keep editing" });
    if (keep) await user.click(keep);
    expect(mocks.ship).toHaveBeenCalledOnce();
    await act(async () => finish());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      await screen.findByRole("heading", { name: "Pallet shipped out" }),
    ).toBeVisible();
    await waitFor(() =>
      expect(window.location.pathname + window.location.hash).toBe(
        "/en/finished-goods/pallets/pallet-a#qr",
      ),
    );
    await nativeBack();
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe("/en/finished-goods?origin=kept#units"),
    );
  } finally {
    view.unmount();
    stop();
  }
});

it.each([
  [
    "NOT_FOUND",
    "This pallet has already shipped out or was removed. Close this to see its current state.",
  ],
  [
    "STALE_REVISION",
    "This pallet changed in another session. Close this, check the pallet and try again.",
  ],
  [
    "RELEASE_RESERVATION_FIRST",
    "This pallet has a storage reservation. Cancel the reservation before shipping it out.",
  ],
  [
    "MOVE_ALREADY_ACTIVE",
    "This pallet is being moved. Finish or cancel the move before shipping it out.",
  ],
  [
    "PALLET_SUPPORTING_STACK",
    "Another pallet is stacked on this one. Move the upper pallet before shipping this one out.",
  ],
])("explains a %s refusal and keeps the review open", async (code, text) => {
  mocks.ship.mockResolvedValueOnce(writeFailure(code));
  const user = userEvent.setup();
  render();
  await user.click(shipOut()!);
  await user.click(
    within(review()).getByRole("button", { name: "Ship out pallet" }),
  );
  expect(await within(review()).findByText(text)).toBeVisible();
  expect(
    within(review()).getByRole("button", { name: "Ship out pallet" }),
  ).toBeEnabled();
  expect(
    screen.queryByRole("heading", { name: "Pallet shipped out" }),
  ).toBeNull();
});

it("shows a pallet that left during a refused shipment as missing once the refusal closes", async () => {
  const user = userEvent.setup();
  let refuse!: () => void;
  mocks.ship.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        refuse = () => resolve(writeFailure("NOT_FOUND"));
      }),
  );
  const view = render();
  await user.click(shipOut()!);
  await user.click(
    within(review()).getByRole("button", { name: "Ship out pallet" }),
  );
  // Another session ships or removes the pallet while this write is in flight.
  mocks.detail = null;
  view.rerender(page());
  expect(screen.queryByText("This record is unavailable")).toBeNull();
  await act(async () => refuse());
  expect(
    await within(review()).findByText(
      "This pallet has already shipped out or was removed. Close this to see its current state.",
    ),
  ).toBeVisible();
  await user.click(within(review()).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByText("This record is unavailable")).toBeVisible();
  expect(
    screen.queryByRole("heading", { name: "Pallet shipped out" }),
  ).toBeNull();
});

it("resends the same request ID after a transport failure", async () => {
  mocks.ship.mockRejectedValueOnce(new Error("Connection lost"));
  const user = userEvent.setup();
  render();
  await user.click(shipOut()!);
  const confirm = () =>
    within(review()).getByRole("button", { name: "Ship out pallet" });
  await user.click(confirm());
  await waitFor(() => expect(confirm()).toBeEnabled());
  expect(within(review()).getByRole("alert")).toBeVisible();
  await user.click(confirm());
  expect(
    await screen.findByRole("heading", { name: "Pallet shipped out" }),
  ).toBeVisible();
  const [first, second] = mocks.ship.mock.calls.map(
    ([args]) => (args as { requestId: string }).requestId,
  );
  expect(mocks.ship).toHaveBeenCalledTimes(2);
  expect(second).toBe(first);
});

it("offers Ship out only where the server accepts it, to managers", () => {
  const cases: [PalletDetail, boolean][] = [
    [stored, true],
    [reservedPalletDetail, false],
    [
      {
        ...stored,
        activeMove: { ...({} as NonNullable<PalletDetail["activeMove"]>) },
      },
      false,
    ],
    [
      {
        ...stored,
        stackChildren: [
          {
            ...({} as PalletDetail["stackChildren"][number]),
            _id: "upper-placement",
          },
        ],
      },
      false,
    ],
    [
      {
        ...stored,
        placement: {
          ...finishedGoodPlacement,
          status: "STORED",
          mode: "LOCATION_ONLY",
          assignmentId: "assignment-a",
        } as unknown as PalletDetail["placement"],
        destination: null,
      },
      true,
    ],
  ];
  for (const [detail, offered] of cases) {
    mocks.detail = detail;
    const view = render();
    expect(Boolean(shipOut())).toBe(offered);
    view.unmount();
  }
  mocks.canManage = false;
  mocks.detail = stored;
  render();
  expect(shipOut()).toBeNull();
});
