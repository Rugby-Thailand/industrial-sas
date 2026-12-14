import { messagesFor } from "@/i18n/messages";
import type * as ClerkModule from "@clerk/nextjs";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { getFunctionName } from "convex/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import type { Candidate, PalletDetail } from "@/lib/convex/finishedGoodsApi";
import type { writeSuccess } from "@tests/fixtures/finished-goods-ui";

const mocks = vi.hoisted(() => ({
  canManage: true,
  authLoaded: true,
  actorId: "user-a",
  push: vi.fn(),
  replace: vi.fn(),
  write:
    vi.fn<
      (name: string, args: unknown) => Promise<ReturnType<typeof writeSuccess>>
    >(),
}));
vi.mock("@clerk/nextjs", async (importOriginal) => {
  const actual = await importOriginal<typeof ClerkModule>();
  return {
    ...actual,
    useAuth: () => ({ isLoaded: mocks.authLoaded, userId: mocks.actorId }),
  };
});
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
  useMutation:
    (ref: Parameters<typeof getFunctionName>[0]) => (args: unknown) =>
      mocks.write(getFunctionName(ref), args),
  useQuery: () => undefined,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
}));

import {
  finishedGoodsWorkspace,
  finishedGoodDestination,
  finishedGoodPlacement,
  reservedPalletDetail,
  writeFailure,
  writeSuccess as success,
} from "@tests/fixtures/finished-goods-ui";
import { PlacementEditor } from "./PlacementEditor";

const callsFor = (name: string) =>
  mocks.write.mock.calls.filter(([method]) => method.endsWith(`:${name}`));

// A stored pallet with a valid source so the moving reservation path is active.
const storedDetail: PalletDetail = {
  ...reservedPalletDetail,
  pallet: { ...reservedPalletDetail.pallet, status: "STORED" },
  placement: { ...finishedGoodPlacement, status: "STORED" },
};
// Shift the destination so the editor is not "unchanged" from the source.
const movedCandidate: Candidate = { ...finishedGoodDestination, xMm: 500 };

function renderEditor(
  onReserved: () => void,
  candidate = movedCandidate,
  onStale?: () => void,
) {
  return render(
    <NextIntlClientProvider
      locale="en"
      messages={messagesFor("en")}
      timeZone="Asia/Bangkok"
    >
      <PlacementEditor
        warehouseId="warehouse-a"
        detail={storedDetail}
        candidate={candidate}
        destinations={[candidate]}
        moving
        onReserved={onReserved}
        {...(onStale ? { onStale } : {})}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  mocks.canManage = true;
  mocks.authLoaded = true;
  mocks.actorId = "user-a";
  mocks.write.mockResolvedValue(success("move-a"));
});

it("reserves a move and navigates on a current success", async () => {
  const onReserved = vi.fn();
  renderEditor(onReserved);
  fireEvent.click(
    screen.getByRole("button", { name: "Reserve this position" }),
  );
  await waitFor(() => expect(callsFor("reserveMove")).toHaveLength(1));
  await waitFor(() =>
    expect(mocks.replace).toHaveBeenCalledWith(
      "/finished-goods/pallets/pallet-a/move",
    ),
  );
  expect(onReserved).toHaveBeenCalledTimes(1);
  expect(mocks.push).not.toHaveBeenCalled();
});

it("ignores a move reservation that resolves after unmount", async () => {
  let resolveReserve: () => void = () => {};
  mocks.write.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveReserve = () => resolve(success("move-a"));
      }),
  );
  const onReserved = vi.fn();
  const view = renderEditor(onReserved);
  fireEvent.click(
    screen.getByRole("button", { name: "Reserve this position" }),
  );
  await waitFor(() => expect(callsFor("reserveMove")).toHaveLength(1));
  // The pending request id is persisted before the await; capture that state.
  const persisted = localStorage.length;
  view.unmount();
  resolveReserve();
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  // A reservation that settles after unmount must not navigate, must not call
  // the completion callback, and must not clear the persisted request id.
  expect(mocks.push).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
  expect(onReserved).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(persisted);
});

it("blocks reservation when the selected support disappears from the zone preview", () => {
  renderEditor(vi.fn(), {
    ...movedCandidate,
    supportPalletId: "removed-pallet",
    zMm: 500,
    support: { ...movedCandidate.support, zMm: 500 },
    previewSupports: [{ surface: movedCandidate.support }],
  });

  const reserve = screen.getByRole("button", { name: "Reserve this position" });
  expect(reserve).toBeDisabled();
  fireEvent.click(reserve);
  expect(callsFor("reserveMove")).toHaveLength(0);
});

it("retains exact coordinates and the request ID after an interrupted reservation", async () => {
  mocks.write.mockRejectedValueOnce(new Error("Connection lost"));
  const onReserved = vi.fn();
  renderEditor(onReserved);
  const x = screen.getByRole("spinbutton", { name: "X (m)" });
  fireEvent.change(x, { target: { value: "0.537" } });
  const reserve = screen.getByRole("button", { name: "Reserve this position" });
  fireEvent.click(reserve);
  await waitFor(() => expect(screen.getByRole("alert")).toBeVisible());
  expect(x).toHaveValue(0.537);
  expect(onReserved).not.toHaveBeenCalled();

  fireEvent.click(reserve);
  await waitFor(() => expect(onReserved).toHaveBeenCalledTimes(1));
  const calls = callsFor("reserveMove");
  expect(calls).toHaveLength(2);
  expect(calls[0]?.[1]).toMatchObject({
    xMm: 537,
    requestId: expect.any(String),
  });
  expect(calls[1]?.[1]).toEqual(calls[0]?.[1]);
});

it("notifies onStale when reservation is refused because the destination is unavailable", async () => {
  mocks.write.mockResolvedValueOnce(writeFailure("SPACE_OCCUPIED"));
  const onStale = vi.fn();
  renderEditor(vi.fn(), movedCandidate, onStale);
  fireEvent.click(
    screen.getByRole("button", { name: "Reserve this position" }),
  );
  await waitFor(() => expect(screen.getByRole("alert")).toBeVisible());
  expect(onStale).toHaveBeenCalledTimes(1);
});

it("does not notify onStale on transient network errors", async () => {
  mocks.write.mockRejectedValueOnce(new Error("Connection lost"));
  const onStale = vi.fn();
  renderEditor(vi.fn(), movedCandidate, onStale);
  fireEvent.click(
    screen.getByRole("button", { name: "Reserve this position" }),
  );
  await waitFor(() => expect(screen.getByRole("alert")).toBeVisible());
  expect(onStale).not.toHaveBeenCalled();
});
