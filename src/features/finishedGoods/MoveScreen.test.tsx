import { messagesFor } from "@/i18n/messages";
import type * as ClerkModule from "@clerk/nextjs";
import type * as WorkspaceModule from "@/components/providers/WorkspaceProvider";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { NextIntlClientProvider } from "next-intl";
import { pickFinishedGoodsRouteMessages } from "@/i18n/finishedGoodsClientMessages";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PalletDetail } from "@/lib/convex/finishedGoodsApi";
import type { writeSuccess } from "@tests/fixtures/finished-goods-ui";
import type * as BarcodeCameraModule from "./useBarcodeCamera";

const mocks = vi.hoisted(() => ({
  cameraCode: undefined as ((code: string) => void) | undefined,
  canManage: true,
  authLoaded: true,
  actorId: "user-a",
  push: vi.fn(),
  replace: vi.fn(),
  query: vi.fn<(name: string, args?: unknown) => unknown>(),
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
vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).workspaceGrantsModule(
    original,
  ),
);
const convexClient = vi.hoisted(() => ({
  query: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const result = recommendationTestResponse(
      getFunctionName(ref),
      args,
      mocks.query,
    );
    return result === undefined
      ? new Promise(() => {})
      : Promise.resolve(result);
  },
}));
vi.mock("convex/react", () => ({
  useConvex: () => convexClient,
  useMutation:
    (ref: Parameters<typeof getFunctionName>[0]) => (args: unknown) =>
      mocks.write(getFunctionName(ref), args),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip"
      ? undefined
      : recommendationTestResponse(getFunctionName(ref), args, mocks.query),
}));
// The real camera hook runs; only its decoded-code callback is captured.
vi.mock("./useBarcodeCamera", async (importOriginal) => {
  const actual = await importOriginal<typeof BarcodeCameraModule>();
  return {
    ...actual,
    useBarcodeCamera: (
      options: Parameters<typeof actual.useBarcodeCamera>[0],
    ) => {
      mocks.cameraCode = options.onCode;
      return actual.useBarcodeCamera(options);
    },
  };
});
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (warehouseId: string) => ReactNode }) =>
    children("warehouse-a"),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({
    push: mocks.push,
    replace: (href: string) => {
      mocks.replace(href);
      const locale = window.location.pathname.startsWith("/th/") ? "th" : "en";
      window.history.replaceState({}, "", `/${locale}${href}`);
    },
    back: () => window.history.back(),
  }),
}));

import {
  finishedGoodsWorkspace,
  finishedGoodDestination,
  finishedGoodPlacement,
  queryDenied,
  querySuccess,
  reservedPalletDetail,
  writeFailure,
  writeSuccess as success,
  recommendationTestResponse,
} from "@tests/fixtures/finished-goods-ui";
import {
  listedCandidate,
  zonePreview,
} from "../../../convex/model/finishedGoods/recommendationView";
import { MoveScreen } from "./MoveScreen";
import { PalletScreen } from "./PalletScreens";

let currentDetail: PalletDetail;
const storedDetail: PalletDetail = {
  ...reservedPalletDetail,
  pallet: { ...reservedPalletDetail.pallet, status: "STORED" },
  placement: { ...finishedGoodPlacement, status: "STORED" },
};
function active(status: "RESERVED" | "IN_TRANSIT" = "RESERVED"): PalletDetail {
  return {
    ...storedDetail,
    activeMove: {
      _id: "move-a",
      _creationTime: 1000,
      orgId: "org-a",
      warehouseId: "warehouse-a",
      palletId: "pallet-a",
      sourcePlacementId: "placement-a",
      targetPlacementId: "placement-b",
      sourceUpdatedAt: 1000,
      targetUpdatedAt: 1000,
      palletUpdatedAt: 1000,
      ownerUserId: "user-a",
      status,
      createdAt: 1000,
      updatedAt: 1000,
      createdByUserId: "user-a",
      updatedByUserId: "user-a",
      sourcePlacement: storedDetail.placement,
      targetPlacement: {
        ...finishedGoodPlacement,
        _id: "placement-b",
        xMm: 500,
      },
      sourceDestination: finishedGoodDestination,
      targetDestination: { ...finishedGoodDestination, xMm: 500 },
      isOwner: true,
      canManageMove: true,
      destinationVerifiedForCurrentUser: false,
    },
  };
}
function renderMove(locale = "en") {
  const element = () => (
    <NextIntlClientProvider
      locale={locale}
      messages={pickFinishedGoodsRouteMessages(messagesFor(locale), "pallet")}
      onError={(error) => {
        throw error;
      }}
      timeZone="Asia/Bangkok"
    >
      <MoveScreen palletId="pallet-a" />
    </NextIntlClientProvider>
  );
  const result = render(element());
  return { ...result, refresh: () => result.rerender(element()) };
}
async function renderMoveSelection(locale = "en") {
  const view = renderMove(locale);
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}
const callsFor = (name: string) =>
  mocks.write.mock.calls.filter(([method]) => method.endsWith(`:${name}`));
beforeEach(() => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/pallets/pallet-a/move",
  );
  localStorage.clear();
  sessionStorage.clear();
  mocks.canManage = true;
  mocks.authLoaded = true;
  mocks.actorId = "user-a";
  currentDetail = storedDetail;
  mocks.push.mockReset();
  mocks.replace.mockReset();
  mocks.write.mockReset().mockResolvedValue(success("move-a"));
  mocks.query.mockReset().mockImplementation((name) =>
    name.endsWith(":getPallet")
      ? querySuccess(currentDetail)
      : querySuccess({
          candidates: [{ ...finishedGoodDestination, xMm: 500 }],
          reasons: [],
        }),
  );
});
function enterCode(label: string, value: string) {
  if (!screen.queryByRole("textbox", { name: label }))
    fireEvent.click(
      screen.getByRole("button", { name: "Enter code (optional)" }),
    );
  fireEvent.change(screen.getByRole("textbox", { name: label }), {
    target: { value },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify entered code" }));
}
it("shows the access denial for a denied pallet read instead of an unavailable record", () => {
  mocks.query.mockImplementation((name) =>
    name.endsWith(":getPallet")
      ? queryDenied("req_move_denied")
      : querySuccess({ candidates: [], reasons: [] }),
  );
  renderMove();
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("Access denied");
  expect(alert).toHaveTextContent("req_move_denied");
  expect(
    screen.queryByText("This record is unavailable"),
  ).not.toBeInTheDocument();
});
describe("stored pallet movement", () => {
  it("clears the checkbox when a target revision changes or the screen is reopened", () => {
    currentDetail = active("IN_TRANSIT");
    const view = renderMove();
    fireEvent.click(screen.getByRole("checkbox"));
    currentDetail = {
      ...currentDetail,
      activeMove: {
        ...currentDetail.activeMove!,
        targetUpdatedAt: currentDetail.activeMove!.targetUpdatedAt + 1,
      },
    };
    view.refresh();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox"));
    view.unmount();
    renderMove();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });

  it.each(["RESERVED", "IN_TRANSIT"] as const)(
    "confirms %s with a checkbox and no identity input",
    async (status) => {
      currentDetail = active(status);
      renderMove();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      const button = screen.getByRole("button", {
        name: status === "RESERVED" ? "Start move" : "Confirm move complete",
      });
      expect(button).toBeDisabled();
      fireEvent.click(screen.getByRole("checkbox"));
      expect(button).toBeEnabled();
      fireEvent.click(button);
      const operation = status === "RESERVED" ? "startMove" : "completeMove";
      await waitFor(() => expect(callsFor(operation)).toHaveLength(1));
      expect(callsFor(operation)[0]?.[1]).toMatchObject({
        confirmationMethod: "ACKNOWLEDGEMENT",
        physicalConfirmed: true,
      });
      expect(callsFor(operation)[0]?.[1]).not.toHaveProperty("code");
    },
  );
  it("clears acknowledgement on changing verification method and allows an explicit checkbox fallback", () => {
    currentDetail = active("IN_TRANSIT");
    renderMove();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: "Enter code (optional)" }),
    );
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(
      screen.getByRole("button", { name: "Confirm move complete" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Use checkbox instead" }),
    );
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(
      screen.getByRole("button", { name: "Confirm move complete" }),
    ).toBeEnabled();
  });
  it("returns to the held source using acknowledgement only", async () => {
    currentDetail = active("IN_TRANSIT");
    renderMove();
    fireEvent.click(screen.getByRole("button", { name: "Return to source" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm returned" }),
    );
    await waitFor(() => expect(callsFor("returnMove")).toHaveLength(1));
    expect(callsFor("returnMove")[0]?.[1]).toMatchObject({
      confirmationMethod: "ACKNOWLEDGEMENT",
      physicalConfirmed: true,
    });
  });

  it.each([
    ["en", "Current stored position", "From", "Floor 4", "Orientation"],
    ["th", "ตำแหน่งจัดเก็บปัจจุบัน", "จาก", "ชั้น 4", "ทิศทาง"],
  ])(
    "shows the exact current source compactly in %s without changing it when editing a destination",
    async (locale, sourceLabel, fromLabel, floorLabel, orientationLabel) => {
      currentDetail = {
        ...storedDetail,
        placement: {
          ...finishedGoodPlacement,
          status: "STORED",
          xMm: 125,
          yMm: 350,
          zMm: 1400,
          rotation: 90,
        },
        destination: {
          ...finishedGoodDestination,
          supportLabel: "Lower P-002",
          positionCode: "POS-007",
        },
      };
      await renderMoveSelection(locale);
      const source = screen.getByRole("region", { name: sourceLabel });
      expect(
        within(source).getByRole("heading", { name: fromLabel }),
      ).toBeInTheDocument();
      for (const identity of [
        "BLDG-A",
        floorLabel,
        "FG-1",
        "Lower P-002",
        "POS-007",
      ]) {
        expect(source).toHaveTextContent(identity);
      }
      expect(source).toHaveTextContent("X0.125 m");
      expect(source).toHaveTextContent("Y0.35 m");
      expect(source).toHaveTextContent(
        locale === "en" ? "Base elevation1.4 m" : "ระดับฐาน1.4 m",
      );
      expect(source).toHaveTextContent(`${orientationLabel}90°`);
      fireEvent.change(screen.getByRole("spinbutton", { name: "X (m)" }), {
        target: { value: "0.7" },
      });
      expect(source).toHaveTextContent("X0.125 m");
      expect(mocks.write).not.toHaveBeenCalled();
    },
  );

  it("searches location names/codes, buildings, floors and supports without changing the destination", async () => {
    mocks.query.mockImplementation((name) =>
      name.endsWith(":getPallet")
        ? querySuccess(currentDetail)
        : querySuccess({
            candidates: [
              { ...finishedGoodDestination, xMm: 500 },
              {
                ...finishedGoodDestination,
                zoneId: "zone-b",
                locationId: "location-b",
                locationName: "Dispatch",
                locationCode: "SHIP-Z02",
                buildingName: "Outbound Warehouse",
                buildingCode: "OUT-B",
                floorNumber: 7,
                supportPositionId: "rack-b",
                supportLabel: "Loading rack",
                supportCode: "RACK-07",
              },
            ],
            reasons: [],
          }),
    );
    await renderMoveSelection();
    const search = screen.getByRole("textbox", {
      name: "Search move destinations",
    });
    for (const value of [
      "dispatch",
      "SHIP-Z02",
      "outbound",
      "out-b",
      "Floor 7",
      "ชั้น 7",
      "Loading rack",
      "rack-07",
    ]) {
      fireEvent.change(search, { target: { value } });
      const options = screen.getByRole("region", {
        name: "Destination options",
      });
      expect(within(options).getAllByRole("button")).toHaveLength(1);
      expect(
        within(options).getByRole("button", { name: /Dispatch/ }),
      ).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByRole("spinbutton", { name: "X (m)" })).toHaveValue(
        0.5,
      );
      expect(screen.getByText("1 / 2")).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(
      within(
        screen.getByRole("region", { name: "Destination options" }),
      ).getAllByRole("button"),
    ).toHaveLength(2);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("keeps the selected destination and edited coordinates through an empty search and clear", async () => {
    mocks.query.mockImplementation((name) =>
      name.endsWith(":getPallet")
        ? querySuccess(currentDetail)
        : querySuccess({
            candidates: [
              { ...finishedGoodDestination, xMm: 500 },
              {
                ...finishedGoodDestination,
                zoneId: "zone-b",
                locationId: "location-b",
                locationName: "Dispatch",
                xMm: 600,
              },
            ],
            reasons: [],
          }),
    );
    await renderMoveSelection();
    fireEvent.click(
      within(
        screen.getByRole("region", { name: "Destination options" }),
      ).getByRole("button", { name: /Dispatch/ }),
    );
    fireEvent.change(screen.getByRole("spinbutton", { name: "X (m)" }), {
      target: { value: "0.7" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search move destinations" }),
      { target: { value: "missing location" } },
    );
    expect(screen.getByText("No matching destinations")).toHaveAttribute(
      "role",
      "status",
    );
    expect(screen.getByText("0 / 2")).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "X (m)" })).toHaveValue(0.7);
    expect(mocks.write).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(
      within(
        screen.getByRole("region", { name: "Destination options" }),
      ).getByRole("button", { name: /Dispatch/ }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("spinbutton", { name: "X (m)" })).toHaveValue(0.7);
    fireEvent.click(
      screen.getByRole("button", { name: "Reserve this position" }),
    );
    await waitFor(() => expect(callsFor("reserveMove")).toHaveLength(1));
    expect(callsFor("reserveMove")[0]?.[1]).toMatchObject({
      zoneId: "zone-b",
      xMm: 700,
    });
  });

  it("automatically selects a pallet top during movement and preserves its support", async () => {
    const stack = {
      ...finishedGoodDestination,
      supportPalletId: "lower-pallet",
      supportCode: "LOWER-1",
      zMm: 1400,
      support: {
        ...finishedGoodDestination.support,
        zMm: 1400,
        heightMm: 1600,
      },
    };
    mocks.query.mockImplementation((name) =>
      name.endsWith(":getPallet")
        ? querySuccess(currentDetail)
        : querySuccess({
            candidates: [finishedGoodDestination, stack],
            reasons: [],
          }),
    );
    await renderMoveSelection();
    fireEvent.change(screen.getByRole("spinbutton", { name: "X (m)" }), {
      target: { value: "0.3" },
    });
    expect(
      screen.getByText(/Position: X 0.3 m · Y 0.2 m · Z 1.4 m/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Reserve this position" }),
    );
    await waitFor(() => expect(callsFor("reserveMove")).toHaveLength(1));
    expect(callsFor("reserveMove")[0]?.[1]).toMatchObject({
      supportPalletId: "lower-pallet",
      expectedSourcePlacementId: "placement-a",
    });
    expect(callsFor("reserveMove")[0]?.[1]).not.toHaveProperty("zMm");
  });

  it("reviews source and target before reserving with a source revision", async () => {
    await renderMoveSelection();
    expect(screen.getAllByText("From").length).toBeGreaterThan(0);
    expect(screen.getAllByText("To").length).toBeGreaterThan(0);
    expect(mocks.write).not.toHaveBeenCalled();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Reason (optional)" }),
      { target: { value: "Closer to dispatch" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Reserve this position" }),
    );
    await waitFor(() => expect(callsFor("reserveMove")).toHaveLength(1));
    expect(callsFor("reserveMove")[0]?.[1]).toMatchObject({
      palletId: "pallet-a",
      expectedSourcePlacementId: "placement-a",
      xMm: 500,
      yMm: 200,
    });
  });
  it("does not reserve an unchanged position", async () => {
    mocks.query.mockImplementation((name) =>
      name.endsWith(":getPallet")
        ? querySuccess(currentDetail)
        : querySuccess({ candidates: [finishedGoodDestination], reasons: [] }),
    );
    await renderMoveSelection();
    expect(
      screen.getByRole("button", { name: "Reserve this position" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Choose a different position or orientation."),
    ).toBeInTheDocument();
  });
  it("requires correct pallet identification and physical pickup", async () => {
    currentDetail = active();
    renderMove();
    const start = screen.getByRole("button", { name: "Start move" });
    expect(start).toBeDisabled();
    enterCode("Pallet code", "WRONG");
    await waitFor(() =>
      expect(
        screen.getByText(/This code does not identify/),
      ).toBeInTheDocument(),
    );
    expect(callsFor("startMove")).toHaveLength(0);
    enterCode("Pallet code", "P-001");
    await screen.findByText("Pallet identified");
    expect(start).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /Picked up/ }));
    fireEvent.click(start);
    await waitFor(() => expect(callsFor("startMove")).toHaveLength(1));
    expect(callsFor("startMove")[0]?.[1]).toMatchObject({
      code: "P-001",
      method: "MANUAL",
      physicalConfirmed: true,
      moveId: "move-a",
    });
  });
  it("identifies a manually typed pallet code regardless of case, as startMove does", async () => {
    currentDetail = active();
    renderMove();
    enterCode("Pallet code", "  p-001 ");
    await screen.findByText("Pallet identified");
    expect(screen.queryByText(/This code does not identify/)).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /Picked up/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start move" }));
    await waitFor(() => expect(callsFor("startMove")).toHaveLength(1));
    expect(callsFor("startMove")[0]?.[1]).toMatchObject({
      code: "p-001",
      method: "MANUAL",
    });
  });
  it("requires the pallet QR for a camera read while still accepting the QR payload", async () => {
    currentDetail = active();
    renderMove();
    const start = screen.getByRole("button", { name: "Start move" });
    const pickup = screen.getByRole("checkbox", { name: /Picked up/ });
    fireEvent.click(pickup);
    expect(start).toBeEnabled();
    expect(screen.queryByRole("textbox", { name: "Pallet code" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Scan QR (optional)" }));
    const camera = screen.getByRole("dialog", { name: "Scan Pallet code" });
    expect(within(camera).getByText(/P-001/)).toBeVisible();
    act(() => mocks.cameraCode!("P-001"));
    const refusal = await within(camera).findByRole("alert");
    expect(refusal).toHaveTextContent(
      "Scan the QR label on this pallet, or type its code in the field.",
    );
    expect(refusal).toHaveTextContent("Scanned code");
    expect(refusal).toHaveTextContent("P-001");
    expect(start).toBeDisabled();
    expect(callsFor("startMove")).toHaveLength(0);
    const scanAgain = within(camera).getByRole("button", {
      name: "Scan again",
    });
    expect(scanAgain).toHaveFocus();
    fireEvent.click(scanAgain);
    act(() => mocks.cameraCode!("ISAS:PALLET:1:pallet-a"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await screen.findByText("Pallet identified");
    expect(pickup).not.toBeChecked();
    expect(start).toBeDisabled();
    fireEvent.click(pickup);
    fireEvent.click(start);
    await waitFor(() => expect(callsFor("startMove")).toHaveLength(1));
    expect(callsFor("startMove")[0]?.[1]).toMatchObject({
      code: "ISAS:PALLET:1:pallet-a",
      method: "SCAN",
    });
  });
  it("resumes transit and requires current operator verification plus placement acknowledgement", async () => {
    currentDetail = active("IN_TRANSIT");
    const view = renderMove();
    expect(
      screen.queryByRole("button", { name: "Start move" }),
    ).not.toBeInTheDocument();
    const complete = screen.getByRole("button", {
      name: "Confirm move complete",
    });
    expect(complete).toBeDisabled();
    enterCode("Destination code", finishedGoodDestination.locationQrValue);
    await waitFor(() =>
      expect(callsFor("verifyMoveDestination")).toHaveLength(1),
    );
    expect(complete).toBeDisabled();
    currentDetail = {
      ...currentDetail,
      activeMove: {
        ...currentDetail.activeMove!,
        destinationVerifiedForCurrentUser: true,
      },
    };
    view.refresh();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /shown position and orientation/ }),
    );
    fireEvent.click(complete);
    await waitFor(() => expect(callsFor("completeMove")).toHaveLength(1));
    expect(callsFor("completeMove")[0]?.[1]).toMatchObject({
      physicalConfirmed: true,
    });
  });
  it("opens the destination camera on the first tap and still requires physical placement", async () => {
    currentDetail = active("IN_TRANSIT");
    const view = renderMove();
    const complete = screen.getByRole("button", {
      name: "Confirm move complete",
    });
    expect(
      screen.queryByRole("textbox", { name: "Destination code" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Scan QR (optional)" }));
    const camera = await screen.findByRole("dialog", {
      name: "Scan Destination code",
    });
    expect(within(camera).getByText(/Expected destination/)).toBeVisible();
    act(() => mocks.cameraCode!(finishedGoodDestination.locationQrValue));
    await waitFor(() => expect(camera).not.toBeInTheDocument());
    expect(callsFor("verifyMoveDestination")[0]?.[1]).toMatchObject({
      code: finishedGoodDestination.locationQrValue,
      method: "SCAN",
    });
    currentDetail = {
      ...currentDetail,
      activeMove: {
        ...currentDetail.activeMove!,
        destinationVerifiedForCurrentUser: true,
      },
    };
    view.refresh();
    expect(complete).toBeDisabled();
    expect(callsFor("completeMove")).toHaveLength(0);
    fireEvent.click(
      screen.getByRole("checkbox", { name: /shown position and orientation/ }),
    );
    expect(complete).toBeEnabled();
  });
  it.each(["RESERVED", "IN_TRANSIT"] as const)(
    "requires a reason and physical check to recover a %s move",
    async (status) => {
      currentDetail = active(status);
      currentDetail = {
        ...currentDetail,
        activeMove: {
          ...currentDetail.activeMove!,
          isOwner: false,
          canRecover: true,
        },
      };
      renderMove();
      const action = screen.getByRole("button", {
        name:
          status === "RESERVED"
            ? "Release unused reservation"
            : "Take over move",
      });
      expect(action).toBeDisabled();
      fireEvent.change(
        screen.getByRole("textbox", { name: /Reason for recovery/ }),
        { target: { value: "Shift ended" } },
      );
      expect(action).toBeDisabled();
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(action);
      await waitFor(() => expect(callsFor("recoverMove")).toHaveLength(1));
      expect(callsFor("recoverMove")[0]?.[1]).toMatchObject({
        expectedOwnerUserId: "user-a",
        expectedStatus: status,
        reason: "Shift ended",
        physicalConfirmed: true,
      });
    },
  );
  it("blocks another operator from mutating a move", () => {
    currentDetail = active("IN_TRANSIT");
    currentDetail = {
      ...currentDetail,
      activeMove: { ...currentDetail.activeMove!, isOwner: false },
    };
    renderMove();
    expect(screen.getByText("View-only move")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Confirm move complete" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Return to source" }),
    ).not.toBeInTheDocument();
  });
  it("opens the source camera on the first tap and closes back to the physical return", async () => {
    currentDetail = active("IN_TRANSIT");
    stopTracking = trackAppHistory();
    renderMove();
    fireEvent.click(screen.getByRole("button", { name: "Return to source" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).queryByRole("textbox", { name: "Source code" }),
    ).toBeNull();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Scan source QR (optional)" }),
    );
    const camera = await screen.findByRole("dialog", {
      name: "Scan Source code",
    });
    fireEvent.click(
      within(camera).getByRole("button", { name: "Close camera" }),
    );
    await waitFor(() => expect(camera).not.toBeInTheDocument());
    expect(dialog).toBeVisible();
    expect(
      within(dialog).getByRole("textbox", { name: "Source code" }),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Confirm returned" }),
    ).toBeDisabled();
    await traverse("back");
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(callsFor("returnMove")).toHaveLength(0);
  });
  it("offers a verified physical return, never cancel after pickup", async () => {
    currentDetail = active("IN_TRANSIT");
    stopTracking = trackAppHistory();
    renderMove();
    expect(
      screen.queryByRole("button", { name: "Cancel move" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Return to source" }));
    const dialog = screen.getByRole("dialog");
    const confirm = within(dialog).getByRole("button", {
      name: "Confirm returned",
    });
    expect(confirm).toBeDisabled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Enter code (optional)" }),
    );
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Source code" }),
      { target: { value: finishedGoodDestination.locationQrValue } },
    );
    const sourceEntry = window.location.search;
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Scan source QR (optional)" }),
    );
    const camera = await screen.findByRole("dialog", {
      name: "Scan Source code",
    });
    expect(within(camera).getByText(/Expected source/)).toBeVisible();
    await waitFor(() => expect(window.location.search).not.toBe(sourceEntry));
    await traverse("back");
    await waitFor(() => expect(camera).not.toBeInTheDocument());
    expect(window.location.search).toBe(sourceEntry);
    expect(dialog).toBeVisible();
    expect(
      within(dialog).getByRole("textbox", { name: "Source code" }),
    ).toHaveValue(finishedGoodDestination.locationQrValue);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Verify entered code" }),
    );
    await within(dialog).findByText("Source code captured");
    expect(confirm).toBeDisabled();
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: /Returned P-/ }),
    );
    fireEvent.click(confirm);
    await waitFor(() => expect(callsFor("returnMove")).toHaveLength(1));
    await waitFor(() =>
      expect(window.location.pathname).toBe(
        "/en/finished-goods/pallets/pallet-a",
      ),
    );
  });
  it("keeps the prepared move on a failed cancellation and retries the same request", async () => {
    currentDetail = active();
    mocks.write.mockRejectedValueOnce(new Error("Connection lost"));
    renderMove();
    fireEvent.click(screen.getByRole("button", { name: "Cancel move" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Cancel move" }),
    );
    await waitFor(() => expect(callsFor("cancelMove")).toHaveLength(1));
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Cancel move" }),
      ).toBeEnabled(),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Cancel move" }),
    );
    await waitFor(() => expect(callsFor("cancelMove")).toHaveLength(2));
    expect(callsFor("cancelMove")[0]?.[1]).toEqual(
      callsFor("cancelMove")[1]?.[1],
    );
  });
  it("replaces a prepared destination using the same move identity", async () => {
    currentDetail = active();
    renderMove();
    fireEvent.click(screen.getByRole("button", { name: "Change destination" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Reserve this position" }),
    );
    await waitFor(() => expect(callsFor("reserveMove")).toHaveLength(1));
    expect(callsFor("reserveMove")[0]?.[1]).toMatchObject({
      moveId: "move-a",
      expectedSourcePlacementId: "placement-a",
    });
    await screen.findByRole("button", { name: "Start move" });
  });
  it("records an issue without offering a cancel after pickup", async () => {
    currentDetail = active("IN_TRANSIT");
    renderMove();
    fireEvent.click(screen.getByRole("button", { name: "Report an issue" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("button", { name: "Save issue" }),
    ).toBeDisabled();
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Describe the issue" }),
      { target: { value: "Aisle is blocked" } },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Save issue" }));
    await waitFor(() => expect(callsFor("reportMoveIssue")).toHaveLength(1));
    expect(callsFor("cancelMove")).toHaveLength(0);
    await screen.findByText("Issue saved. Both spaces remain held.");
  });
  it("shows no-fit without changing the source and blocks read-only direct navigation", async () => {
    mocks.query.mockImplementation((name) =>
      name.endsWith(":getPallet")
        ? querySuccess(currentDetail)
        : querySuccess({ candidates: [], reasons: ["NO_FREE_FOOTPRINT"] }),
    );
    const view = await renderMoveSelection();
    expect(screen.getByText("No suitable space found")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Current stored position" }),
    ).toBeInTheDocument();
    expect(mocks.write).not.toHaveBeenCalled();
    mocks.canManage = false;
    view.refresh();
    expect(screen.getByText("View-only access")).toBeInTheDocument();
    expect(
      screen.queryByText("From · Current stored position"),
    ).not.toBeInTheDocument();
  });
  it.each([
    [
      "en",
      [
        "This location holds units scanned without coordinates. Choose another location, or ask a supervisor to check the units and release any wrong assignment from its unit details.",
        "A pallet that could support this one has an active move. Finish or cancel that move to use its top.",
        "No valid position meets the current dimensions and storage constraints.",
      ],
    ],
    [
      "th",
      [
        "มีหน่วยที่สแกนเก็บโดยไม่มีพิกัด เลือกจุดอื่น หรือให้ผู้ดูแลตรวจสอบหน่วยจริงและปล่อยรายการที่บันทึกผิดในหน้ารายละเอียดหน่วย",
        "พาเลทที่อาจรองรับได้กำลังถูกย้าย กรุณาย้ายให้เสร็จหรือยกเลิกก่อนใช้ด้านบน",
        "ไม่มีตำแหน่งที่ตรงกับขนาดและข้อกำหนดการจัดเก็บในขณะนี้",
      ],
    ],
  ])(
    "lists distinct move destination refusals once in %s",
    async (locale, expected) => {
      mocks.query.mockImplementation((name) =>
        name.endsWith(":getPallet")
          ? querySuccess(currentDetail)
          : querySuccess({
              candidates: [],
              reasons: [
                "LOCATION_GEOMETRY_UNKNOWN",
                "STACK_SUPPORT_MOVING",
                "UNMAPPED_A",
                "UNMAPPED_B",
              ],
            }),
      );
      await renderMoveSelection(locale);
      const list = screen.getAllByRole("list").at(-1)!;
      expect(
        within(list)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(expected);
    },
  );
  it("shows the move state in both workspace and detail summaries, never a green Stored badge", () => {
    currentDetail = active("IN_TRANSIT");
    const view = renderMove();
    expect(
      screen.queryByText("Stored", { exact: true }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Moving", { exact: true })).toBeInTheDocument();
    view.unmount();
    render(
      <NextIntlClientProvider
        locale="en"
        messages={pickFinishedGoodsRouteMessages(messagesFor("en"), "pallet")}
        onError={(error) => {
          throw error;
        }}
        timeZone="Asia/Bangkok"
      >
        <PalletScreen palletId="pallet-a" />
      </NextIntlClientProvider>,
    );
    expect(
      screen.queryByText("Stored", { exact: true }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Moving", { exact: true })).toBeInTheDocument();
    expect(
      screen.getByText("Last confirmed source position · Pallet in transit"),
    ).toBeInTheDocument();
  });
});

it.each(["en", "th"])(
  "excludes non-fitting previews from available move destinations in %s",
  async (locale) => {
    mocks.query.mockImplementation((name) =>
      name.endsWith(":getPallet")
        ? querySuccess(currentDetail)
        : querySuccess({
            candidates: [finishedGoodDestination],
            previewCandidates: [
              {
                ...finishedGoodDestination,
                zoneId: "full-zone",
                locationName: "FULL-B unavailable",
              },
              {
                ...finishedGoodDestination,
                zoneId: "small-rack",
                locationName: "Rack too small",
              },
            ],
            reasons: [],
          }),
    );
    await renderMoveSelection(locale);
    expect(screen.queryByText("FULL-B unavailable")).not.toBeInTheDocument();
    expect(screen.queryByText("Rack too small")).not.toBeInTheDocument();
    const heading = screen.getByRole("heading", {
      name: locale === "en" ? "Available destinations" : "ปลายทางที่ใช้ได้",
    });
    // The count sits beside the heading, not in its name.
    expect(heading.parentElement!.parentElement).toHaveTextContent(/1$/);
  },
);

it("ranks move destinations from the list and previews only the selected zone", async () => {
  mocks.query.mockImplementation((name, args) =>
    name.endsWith(":getPallet")
      ? querySuccess(currentDetail)
      : name.endsWith(":recommendationZone")
        ? querySuccess(
            (args as { zoneId: string }).zoneId ===
              finishedGoodDestination.zoneId
              ? zonePreview(finishedGoodDestination)
              : null,
          )
        : querySuccess({
            candidates: [listedCandidate(finishedGoodDestination)],
            reasons: [],
          }),
  );
  await renderMoveSelection();
  expect(
    mocks.query.mock.calls.find(([name]) =>
      name.endsWith(":recommendMove"),
    )?.[1],
  ).toEqual({ warehouseId: "warehouse-a", palletId: "pallet-a", view: "list" });
  expect(
    new Set(
      mocks.query.mock.calls
        .filter(([name]) => name.endsWith(":recommendationZone"))
        .map(([, args]) => (args as { zoneId: string }).zoneId),
    ),
  ).toEqual(new Set([finishedGoodDestination.zoneId]));
  expect(
    screen.getByRole("button", { name: "Reserve this position" }),
  ).toBeVisible();
});

it("shows no suitable move destination when only invalid previews remain", async () => {
  mocks.query.mockImplementation((name) =>
    name.endsWith(":getPallet")
      ? querySuccess(currentDetail)
      : querySuccess({
          candidates: [],
          previewCandidates: [
            { ...finishedGoodDestination, locationName: "FULL-B unavailable" },
          ],
          reasons: ["HEIGHT_EXCEEDED"],
        }),
  );
  await renderMoveSelection();
  expect(screen.getByText("No suitable space found")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Reserve this position" }),
  ).not.toBeInTheDocument();
  expect(mocks.write).not.toHaveBeenCalled();
});

it("retries failed move destination loads in place and refreshes candidates on reservation conflict", async () => {
  let failLoad = true;
  mocks.query.mockImplementation((name) =>
    name.endsWith(":getPallet")
      ? querySuccess(currentDetail)
      : failLoad
        ? { ok: false, requestId: "failed-move" }
        : querySuccess({
            candidates: [{ ...finishedGoodDestination, xMm: 500 }],
            reasons: [],
          }),
  );
  await renderMoveSelection();
  const retry = screen.getByRole("button", { name: "Try again" });
  expect(retry).toBeVisible();
  failLoad = false;
  fireEvent.click(retry);
  const reserve = await screen.findByRole("button", {
    name: "Reserve this position",
  });
  expect(reserve).toBeEnabled();

  const recommendMoveCalls = () =>
    mocks.query.mock.calls.filter(
      ([name, args]) => name.endsWith(":recommendMove") && args !== undefined,
    ).length;
  const callsBefore = recommendMoveCalls();
  mocks.write.mockResolvedValueOnce(writeFailure("SPACE_OCCUPIED"));
  fireEvent.click(reserve);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /reserved this space/,
  );
  await waitFor(() => expect(recommendMoveCalls()).toBe(callsBefore + 1));
});

it("does not navigate when a move completion resolves after unmount", async () => {
  currentDetail = active("IN_TRANSIT");
  currentDetail = {
    ...currentDetail,
    activeMove: {
      ...currentDetail.activeMove!,
      destinationVerifiedForCurrentUser: true,
    },
  };
  let resolveComplete: () => void = () => {};
  mocks.write.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveComplete = () => resolve(success("move-a"));
      }),
  );
  const view = renderMove();
  fireEvent.click(
    screen.getByRole("checkbox", { name: /shown position and orientation/ }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Confirm move complete" }),
  );
  await waitFor(() => expect(callsFor("completeMove")).toHaveLength(1));
  view.unmount();
  resolveComplete();
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  expect(mocks.push).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
});
describe("native move foreground Back", () => {
  it.each(["header", "native"])(
    "%s Back returns from Change destination to the prepared move",
    async (kind) => {
      currentDetail = active();
      window.history.replaceState(
        { appNavigationIndex: 0 },
        "",
        "/en/finished-goods?origin=1#source",
      );
      window.history.pushState(
        { appNavigationIndex: 1 },
        "",
        "/en/finished-goods/pallets/pallet-a/move?kept=yes#position",
      );
      renderMove();
      expect(
        screen.getByRole("heading", { name: "Move prepared" }),
      ).toBeVisible();
      fireEvent.click(
        screen.getByRole("button", { name: "Change destination" }),
      );
      expect(
        await screen.findByRole("button", { name: "Reserve this position" }),
      ).toBeVisible();
      await act(async () => {
        const popped = new Promise<void>((resolve) =>
          window.addEventListener("popstate", () => resolve(), { once: true }),
        );
        if (kind === "header")
          fireEvent.click(screen.getByRole("button", { name: "Back" }));
        else window.history.back();
        await popped;
      });
      await waitFor(() =>
        expect(
          screen.getByRole("heading", { name: "Move prepared" }),
        ).toBeVisible(),
      );
      expect(window.location.pathname).toBe(
        "/en/finished-goods/pallets/pallet-a/move",
      );
      expect(window.location.search).toBe("?kept=yes");
      expect(window.location.hash).toBe("#position");
      expect(mocks.write).not.toHaveBeenCalled();
    },
  );
});

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
describe("native move pending departure", () => {
  it("blocks native Back while Start move is in flight", async () => {
    currentDetail = active();
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/finished-goods?origin=1#source",
    );
    window.history.pushState(
      { appNavigationIndex: 1 },
      "",
      "/en/finished-goods/pallets/pallet-a/move?kept=yes#position",
    );
    mocks.write.mockImplementation(() => new Promise(() => {}));
    render(
      <NextIntlClientProvider
        locale="en"
        messages={pickFinishedGoodsRouteMessages(messagesFor("en"), "pallet")}
        onError={(error) => {
          throw error;
        }}
        timeZone="Asia/Bangkok"
      >
        <NavigationGuardProvider>
          <MoveScreen palletId="pallet-a" />
        </NavigationGuardProvider>
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Start move" }));
    await waitFor(() => expect(callsFor("startMove")).toHaveLength(1));
    await act(async () => {
      window.history.back();
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
    });
    expect(window.location.pathname).toBe(
      "/en/finished-goods/pallets/pallet-a/move",
    );
    expect(
      screen.getByRole("dialog", { name: "Discard changes?" }),
    ).toBeVisible();
  });
});

import { trackAppHistory } from "@/lib/browser/appHistory";
let stopTracking: (() => void) | undefined;
afterEach(() => {
  stopTracking?.();
  stopTracking = undefined;
});
function trackedMove(direct = false, selection = false) {
  currentDetail = active();
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    direct
      ? "/th/finished-goods/pallets/pallet-a/move?kept=yes&moveDestination=1#position"
      : "/th/finished-goods?search=box#source",
  );
  stopTracking = trackAppHistory();
  if (!direct)
    window.history.pushState(
      {},
      "",
      "/th/finished-goods/pallets/pallet-a/move?kept=yes#position",
    );
  const view = renderMove("th");
  if (selection)
    fireEvent.click(screen.getByRole("button", { name: "เปลี่ยนปลายทาง" }));
  return view;
}
async function traverse(delta: "back" | "forward") {
  await act(async () => {
    window.history[delta]();
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
  });
}
it("closes the move camera before leaving, restores it on Forward, and retains the manual draft", async () => {
  currentDetail = active();
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods?origin=yes#list",
  );
  stopTracking = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/pallets/pallet-a/move?kept=yes#position",
  );
  renderMove();
  fireEvent.click(
    screen.getByRole("button", { name: "Enter code (optional)" }),
  );
  const manual = screen.getByRole("textbox", { name: "Pallet code" });
  fireEvent.change(manual, { target: { value: "P-001" } });
  const opener = screen.getByRole("button", { name: "Scan QR (optional)" });
  opener.focus();
  fireEvent.click(opener);
  await screen.findByRole("dialog", { name: "Scan Pallet code" });
  await waitFor(() => expect(window.location.search).toMatch(/overlay/));
  await traverse("back");
  await waitFor(() => expect(opener).toHaveFocus());
  expect(manual).toHaveValue("P-001");
  expect(window.location.search).toBe("?kept=yes");
  expect(window.location.hash).toBe("#position");
  await traverse("forward");
  const camera = await screen.findByRole("dialog", {
    name: "Scan Pallet code",
  });
  fireEvent.click(within(camera).getByRole("button", { name: "Close camera" }));
  await waitFor(() => expect(window.location.search).toBe("?kept=yes"));
  await traverse("back");
  expect(
    window.location.pathname + window.location.search + window.location.hash,
  ).toBe("/en/finished-goods?origin=yes#list");
  expect(mocks.write).not.toHaveBeenCalled();
});

it("explicit destination Cancel consumes its step and next Back restores the actual locale query and hash origin", async () => {
  trackedMove(false, true);
  fireEvent.click(screen.getByRole("button", { name: "ยกเลิก" }));
  await waitFor(() => expect(window.location.search).toBe("?kept=yes"));
  await traverse("back");
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/th/finished-goods?search=box#source"),
  );
  expect(mocks.write).not.toHaveBeenCalled();
});
it("Forward restores the move destination step and remount retains its connected ownership", async () => {
  const view = trackedMove(false, true);
  await traverse("back");
  await waitFor(() => expect(window.location.search).toBe("?kept=yes"));
  await traverse("forward");
  await waitFor(() =>
    expect(
      new URLSearchParams(window.location.search).get("moveDestination"),
    ).toBe("1"),
  );
  expect(screen.getByRole("button", { name: "ยกเลิก" })).toBeVisible();
  view.unmount();
  renderMove("th");
  expect(screen.getByRole("button", { name: "ยกเลิก" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "ยกเลิก" }));
  await waitFor(() => expect(window.location.search).toBe("?kept=yes"));
});
it("direct destination links dismiss selection before using the safe pallet parent", async () => {
  trackedMove(true);
  fireEvent.click(screen.getByRole("button", { name: "ยกเลิก" }));
  expect(window.location.search).toBe("?kept=yes");
  expect(window.location.hash).toBe("#position");
  fireEvent.click(screen.getByRole("button", { name: "ย้อนกลับ" }));
  expect(mocks.replace).toHaveBeenCalledWith(
    "/finished-goods/pallets/pallet-a",
  );
});

it("explicit issue Close protects its unsent description and discarding consumes only that foreground", async () => {
  currentDetail = active();
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods?origin=yes#list",
  );
  stopTracking = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/pallets/pallet-a/move?kept=yes#position",
  );
  render(
    <NextIntlClientProvider
      locale="en"
      messages={pickFinishedGoodsRouteMessages(messagesFor("en"), "pallet")}
      onError={(error) => {
        throw error;
      }}
      timeZone="Asia/Bangkok"
    >
      <NavigationGuardProvider>
        <MoveScreen palletId="pallet-a" />
      </NavigationGuardProvider>
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Report an issue" }));
  const dialog = await screen.findByRole("dialog", { name: "Report an issue" });
  fireEvent.change(
    within(dialog).getByRole("textbox", { name: "Describe the issue" }),
    { target: { value: "broken carton" } },
  );
  fireEvent.click(
    within(dialog).getAllByRole("button", { name: "Close" }).at(-1)!,
  );
  await screen.findByRole("dialog", { name: "Discard changes?" });
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(
    screen.getByRole("textbox", { name: "Describe the issue" }),
  ).toHaveValue("broken carton");
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Report an issue" }))
      .getAllByRole("button", { name: "Close" })
      .at(-1)!,
  );
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(window.location.search).toBe("?kept=yes"));
  await traverse("back");
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/finished-goods?origin=yes#list"),
  );
  expect(mocks.write).not.toHaveBeenCalled();
});
