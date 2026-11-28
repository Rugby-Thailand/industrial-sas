import {
  cleanup,
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  querySuccess,
  writeFailure,
  writeSuccess,
  measuredPalletDetail,
} from "@tests/fixtures/finished-goods-ui";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { guardedNavigate } from "@/lib/navigationGuard";
import { MAX_SCAN_UNITS } from "../../../convex/model/finishedGoods/scanning";
import { PackageScanScreen } from "./PackageScanScreen";
import { PackingCompletion } from "./PackingCompletion";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  assign: vi.fn(),
  replace: vi.fn(),
  progress: undefined as unknown,
  decode: undefined as ((code: string) => unknown) | undefined,
}));
vi.mock("@/hooks/useDraftKey", () => ({ useDraftKey: () => "actor-a" }));
vi.mock("@/hooks/useCanManage", () => ({ useCanManage: () => true }));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children("warehouse-a"),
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
  useRouter: () => ({ replace: mocks.replace, push: mocks.replace }),
}));
vi.mock("convex/react", () => ({
  useConvex: () => ({
    query: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
      mocks.query(getFunctionName(ref), args),
  }),
  useMutation: () => mocks.assign,
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip"
      ? undefined
      : getFunctionName(ref).endsWith(":getPallet")
        ? querySuccess(measuredPalletDetail)
        : getFunctionName(ref).endsWith(":batchIntakeProgress")
          ? querySuccess(mocks.progress ?? null)
          : querySuccess({
              locationCode: "ZONE-A",
              orderedUnitIds: ["pallet-a"],
            }),
}));
vi.mock("./BarcodeCameraBox", () => ({
  BarcodeCameraBox: ({
    onCode,
    onTypeCode,
    progress,
    actions,
  }: {
    onCode: (code: string) => unknown;
    onTypeCode: () => void;
    progress?: ReactNode;
    actions?: ReactNode;
  }) => {
    mocks.decode = onCode;
    return (
      <>
        <button type="button" onClick={onTypeCode}>
          Type code
        </button>
        {progress}
        {actions}
      </>
    );
  },
}));
const unit = {
  id: "pallet-a",
  code: "P-A",
  productId: "product-a",
  productName: "Boxes",
  batchId: "batch-a",
  storageFormat: "PALLET",
  status: "AWAITING_MEASUREMENT",
  version: 20,
};
const location = {
  zoneId: "zone-a",
  locationId: "location-a",
  buildingId: "building-a",
  floorId: "floor-a",
  code: "ZONE-A",
  name: "Storage A",
  version: "location-version",
};
let stopHistory: (() => void) | undefined;
afterEach(async () => {
  cleanup();
  stopHistory?.();
  vi.restoreAllMocks();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
beforeEach(() => {
  localStorage.clear();
  mocks.progress = undefined;
  window.history.replaceState(
    { __NA: true, appNavigationIndex: 0 },
    "",
    "/en/finished-goods/packages/scan?batchId=batch-a#queue",
  );
  stopHistory = trackAppHistory();
  mocks.assign.mockReset().mockResolvedValue(writeSuccess("assignment-a"));
  mocks.query
    .mockReset()
    .mockImplementation(async (name: string) =>
      querySuccess(
        name.endsWith(":resolvePackageCode")
          ? { ok: true, unit }
          : { ok: true, location },
      ),
    );
});
function show() {
  return renderWithIntl(
    <NavigationGuardProvider>
      <PackageScanScreen batchId="batch-a" />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false, preserveProviders: true },
  );
}
async function add() {
  fireEvent.change(screen.getByRole("textbox", { name: "Package code" }), {
    target: { value: "P-A" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add package" }));
  await waitFor(() =>
    expect(
      screen.getByRole("spinbutton", { name: "Fullness (%)" }),
    ).toHaveValue(100),
  );
}
async function verify() {
  fireEvent.change(
    screen.getByRole("textbox", { name: "Storage location code" }),
    { target: { value: "ZONE-A" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Verify location" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Review storage assignment" }),
    ).toBeEnabled(),
  );
}
async function review() {
  await add();
  await verify();
  fireEvent.click(
    screen.getByRole("button", { name: "Review storage assignment" }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("dialog", { name: "Confirm package storage" }),
    ).toBeVisible(),
  );
}
it("continues the real simple-packing Scan Packages action into inventory assignment", async () => {
  const view = renderWithIntl(
    <PackingCompletion
      summary="1 package"
      units={[]}
      simplePacking
      batchId="batch-a"
      productHref="/finished-goods/products/product-a"
      onReviewBatch={() => {}}
      onPrepareAnother={() => {}}
    />,
    { locale: "en", workspace: false, preserveProviders: true },
  );
  const href = screen
    .getByRole("link", { name: "Scan Packages" })
    .getAttribute("href")!;
  expect(href).toBe("/finished-goods/packages/scan?batchId=batch-a");
  const batchId = new URL(href, "https://example.test").searchParams.get(
    "batchId",
  )!;
  view.rerender(
    <NavigationGuardProvider>
      <PackageScanScreen batchId={batchId} />
    </NavigationGuardProvider>,
  );
  await review();
  expect(mocks.assign).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I placed these packages/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm stored" }));
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: "Packages stored" }),
    ).toBeVisible(),
  );
  expect(mocks.assign).toHaveBeenCalledWith(
    expect.objectContaining({
      warehouseId: "warehouse-a",
      units: [{ unitId: "pallet-a", version: 20, fillPercent: 100 }],
      location: {
        zoneId: "zone-a",
        version: "location-version",
        code: "ZONE-A",
        method: "MANUAL",
      },
      physicalConfirmed: true,
    }),
  );
  expect(mocks.query.mock.calls.map((call) => call[0])).toEqual([
    "finishedGoods/scanning:resolvePackageCode",
    "finishedGoods/scanning:resolveLocationCode",
  ]);
});
it("rejects a package from another batch without losing the selected group", async () => {
  show();
  await add();
  mocks.query.mockResolvedValueOnce(
    querySuccess({
      ok: true,
      unit: { ...unit, id: "other", batchId: "other-batch" },
    }),
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Package code" }), {
    target: { value: "OTHER" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add package" }));
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This label cannot be assigned",
    ),
  );
  expect(screen.getAllByRole("spinbutton")).toHaveLength(1);
  expect(mocks.assign).not.toHaveBeenCalled();
});
it("retains review on conflict and retries the same uncertain assignment request", async () => {
  mocks.assign.mockResolvedValueOnce(writeFailure("UNIT_CHANGED"));
  show();
  await review();
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I placed these packages/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm stored" }));
  await waitFor(() => expect(mocks.assign).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Confirm stored" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm stored" }));
  await waitFor(() => expect(mocks.assign).toHaveBeenCalledTimes(2));
  expect(mocks.assign.mock.calls[0]).toEqual(mocks.assign.mock.calls[1]);
});
it("requires a fresh physical confirmation after fullness changes and returns to the reviewed value", async () => {
  show();
  await review();
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I placed these packages/ }),
  );
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Confirm package storage" }),
    ).toBeNull(),
  );
  const fill = () => screen.getByRole("spinbutton", { name: "Fullness (%)" });
  // A → B → A: the same values again are still a new review.
  fireEvent.change(fill(), { target: { value: "60" } });
  fireEvent.change(fill(), { target: { value: "100" } });
  fireEvent.click(
    screen.getByRole("button", { name: "Review storage assignment" }),
  );
  await screen.findByRole("dialog", { name: "Confirm package storage" });
  expect(
    screen.getByRole("checkbox", { name: /I placed these packages/ }),
  ).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Confirm stored" })).toBeDisabled();
});

it("invalidates the physical confirmation when packages or fullness change after it was checked", async () => {
  show();
  await review();
  const confirm = () => screen.getByRole("button", { name: "Confirm stored" });
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I placed these packages/ }),
  );
  expect(confirm()).toBeEnabled();
  // Native Back returns to editing; the reviewed fullness changes.
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Confirm package storage" }),
    ).toBeNull(),
  );
  fireEvent.change(screen.getByRole("spinbutton", { name: "Fullness (%)" }), {
    target: { value: "60" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Review storage assignment" }),
  );
  await screen.findByRole("dialog", { name: "Confirm package storage" });
  // A fresh review needs a fresh physical confirmation.
  expect(
    screen.getByRole("checkbox", { name: /I placed these packages/ }),
  ).not.toBeChecked();
  expect(confirm()).toBeDisabled();
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I placed these packages/ }),
  );
  fireEvent.click(confirm());
  await waitFor(() => expect(mocks.assign).toHaveBeenCalledOnce());
  expect(mocks.assign.mock.calls[0]![0]).toMatchObject({
    physicalConfirmed: true,
    units: [expect.objectContaining({ fillPercent: 60 })],
  });
});

it("at capacity, refreshes an existing package by any valid identity and refuses a new one visibly", async () => {
  // Canonical QR identities and case variants resolve to the same unit.
  const idOf = (code: string) =>
    code
      .toUpperCase()
      .replace(/^ISAS:PALLET:1:/, "")
      .replace(/^UNIT-/, "");
  mocks.query.mockImplementation(
    async (name: string, args: { code?: string }) =>
      querySuccess(
        name.endsWith(":resolvePackageCode")
          ? {
              ok: true,
              unit: {
                ...unit,
                id: `unit-${idOf(String(args.code))}`,
                code: idOf(String(args.code)),
                version: 30,
              },
            }
          : { ok: true, location },
      ),
  );
  show();
  fireEvent.click(screen.getByRole("button", { name: "Scan packages" }));
  await act(async () => {
    for (let index = 1; index <= MAX_SCAN_UNITS; index++)
      expect(await mocks.decode!(`P-${index}`)).toBe(true);
  });
  const dialog = screen.getByRole("dialog", { name: "Scan packages" });
  // A new package at capacity is looked up, then refused visibly.
  let accepted: unknown;
  await act(async () => {
    accepted = await mocks.decode!("P-EXTRA");
  });
  expect(accepted).toBe(false);
  expect(dialog).toHaveTextContent(
    `This group holds up to ${MAX_SCAN_UNITS} packages. Assign it, then scan the next group.`,
  );
  expect(dialog).toHaveTextContent(`${MAX_SCAN_UNITS} / ${MAX_SCAN_UNITS}`);
  // An existing package scanned by its canonical QR (or lower case) still
  // refreshes, with no refusal.
  for (const identity of ["ISAS:PALLET:1:P-1", "p-2"]) {
    await act(async () => {
      accepted = await mocks.decode!(identity);
    });
    expect(accepted).toBe(true);
  }
  expect(dialog).not.toHaveTextContent("This group holds up to");
  expect(dialog).toHaveTextContent(`${MAX_SCAN_UNITS} / ${MAX_SCAN_UNITS}`);
}, 30_000);

it("reports package lookup errors and queued package count inside the fullscreen scanner", async () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Scan packages" }));
  const dialog = screen.getByRole("dialog", { name: "Scan packages" });
  expect(within(dialog).getByRole("status")).toHaveTextContent(
    "0 / 50 packages",
  );
  mocks.query.mockRejectedValueOnce(new Error("unreadable"));
  await act(async () => {
    expect(await mocks.decode!("WRONG-LABEL")).toBe(false);
  });
  expect(within(dialog).getByRole("alert")).toHaveTextContent(
    "This label cannot be assigned",
  );
  await act(async () => mocks.decode!("P-A"));
  expect(within(dialog).getByRole("status")).toHaveTextContent(
    "1 / 50 packages",
  );
  expect(within(dialog).queryByRole("alert")).toBeNull();

  fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("spinbutton", { name: "Fullness (%)" })).toHaveValue(
    100,
  );
});

it("native Back closes the package scanner and retains the group and query hash", async () => {
  show();
  await add();
  const input = screen.getByRole("textbox", { name: "Storage location code" });
  const opener = screen.getByRole("button", { name: "Scan location" });
  input.focus();
  fireEvent.click(opener);
  await waitFor(() =>
    expect(screen.getByRole("dialog", { name: "Scan location" })).toBeVisible(),
  );
  act(() => window.history.back());
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Scan location" })).toBeNull(),
  );
  expect(screen.getByRole("spinbutton", { name: "Fullness (%)" })).toHaveValue(
    100,
  );
  await waitFor(() => expect(opener).toHaveFocus());
  expect(window.location.search).toContain("batchId=batch-a");
  expect(window.location.hash).toBe("#queue");
});
it("explicit scanner Close consumes its entry before the next Back and rejects late delivery", async () => {
  show();
  screen.getByRole("textbox", { name: "Package code" }).focus();
  const opener = screen.getByRole("button", { name: "Scan packages" });
  fireEvent.click(opener);
  await waitFor(() => expect(screen.getByRole("dialog")).toBeVisible());
  const late = mocks.decode!;
  fireEvent.click(screen.getByRole("button", { name: "Close scanner" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(opener).toHaveFocus());
  await act(async () => late("P-A"));
  expect(mocks.query).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(
      [...new URLSearchParams(window.location.search).keys()].filter((key) =>
        key.startsWith("overlay"),
      ),
    ).toEqual([]),
  );
});
it("protects a pending package write and retains the draft when leaving is canceled", async () => {
  let finish!: (value: ReturnType<typeof writeSuccess>) => void;
  mocks.assign.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  show();
  await review();
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I placed these packages/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm stored" }));
  const leave = vi.fn();
  act(() => guardedNavigate(leave));
  expect(screen.getByTestId("navigation-guard-pending")).toBeVisible();
  expect(leave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  await act(async () => finish(writeSuccess("assignment-a")));
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: "Packages stored" }),
    ).toBeVisible(),
  );
});
it("completed assignment consumes its draft so a later visit starts a fresh assignment", async () => {
  const first = show();
  await review();
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I placed these packages/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm stored" }));
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: "Packages stored" }),
    ).toBeVisible(),
  );
  expect(localStorage.getItem("actor-a:warehouse-a::batch-a")).toBeNull();
  first.unmount();
  show();
  expect(screen.queryByRole("heading", { name: "Packages stored" })).toBeNull();
  expect(screen.getByRole("textbox", { name: "Package code" })).toBeVisible();
  expect(screen.queryByRole("spinbutton", { name: "Fullness (%)" })).toBeNull();
});
it("shows the correct batch and next package on a confirmed scoped scan receipt", async () => {
  mocks.progress = {
    batchId: "batch-a",
    currentStored: true,
    total: 6,
    stored: 2,
    measured: 0,
    row: 2,
    simplePacking: true,
    next: {
      palletId: "pallet-c",
      code: "P-C",
      row: 3,
      status: "AWAITING_PLACEMENT",
    },
  };
  show();
  await review();
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I placed these packages/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm stored" }));
  const next = await screen.findByRole("link", { name: "Next: P-C · row 3" });
  expect(next).toHaveAttribute(
    "href",
    "/finished-goods/packages/scan?unitId=pallet-c&batchId=batch-a",
  );
  expect(screen.getByText("Stored 2/6")).toBeVisible();
  expect(next).toHaveAttribute("data-history", "replace");
  expect(screen.getByRole("link", { name: "View inventory" })).toHaveAttribute(
    "data-history",
    "replace",
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(window.location.search).toBe("?batchId=batch-a");
  expect(window.location.hash).toBe("#queue");
});

it("ignores a previously persisted completed-assignment draft", () => {
  localStorage.setItem(
    "actor-a:warehouse-a::batch-a",
    JSON.stringify({
      units: [{ ...unit, fill: "100" }],
      location,
      sameSize: false,
      physical: true,
      uncertain: false,
      receiptId: "assignment-a",
      locationMethod: "MANUAL",
    }),
  );
  show();
  expect(screen.queryByRole("heading", { name: "Packages stored" })).toBeNull();
  expect(screen.queryByRole("spinbutton", { name: "Fullness (%)" })).toBeNull();
});

it("links each unmet assignment prerequisite to its input and keeps one physical confirmation", async () => {
  show();
  const checklist = within(screen.getByRole("list", { name: "Before review" }));
  // Nothing scanned and no verified destination: both link to their inputs.
  fireEvent.click(
    checklist.getByRole("button", { name: "Add at least one package" }),
  );
  expect(screen.getByRole("textbox", { name: "Package code" })).toHaveFocus();
  await add();
  expect(checklist.getByText("1 of 50 packages scanned")).toBeInTheDocument();
  expect(
    checklist.getByText("Fullness set for every package"),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByRole("spinbutton", { name: "Fullness (%)" }), {
    target: { value: "0" },
  });
  fireEvent.click(
    checklist.getByRole("button", { name: "Set fullness 1–100% for P-A" }),
  );
  expect(
    screen.getByRole("spinbutton", { name: "Fullness (%)" }),
  ).toHaveFocus();
  fireEvent.change(screen.getByRole("spinbutton", { name: "Fullness (%)" }), {
    target: { value: "80" },
  });
  fireEvent.click(
    checklist.getByRole("button", { name: "Location: pending → Verify" }),
  );
  expect(
    screen.getByRole("textbox", { name: "Storage location code" }),
  ).toHaveFocus();
  await verify();
  expect(
    checklist.getByText(`Location ${location.code} · verified`),
  ).toBeInTheDocument();
  // Editing the destination resets verification and blocks review again.
  fireEvent.change(
    screen.getByRole("textbox", { name: "Storage location code" }),
    { target: { value: "OTHER" } },
  );
  expect(
    checklist.getByRole("button", { name: "Location: pending → Verify" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Review storage assignment" }),
  ).toBeDisabled();
  await verify();
  fireEvent.click(
    screen.getByRole("button", { name: "Review storage assignment" }),
  );
  const dialog = within(
    await screen.findByRole("dialog", { name: "Confirm package storage" }),
  );
  // The irreversible step still needs the physical placement confirmation.
  expect(dialog.getByRole("checkbox")).not.toBeChecked();
  expect(dialog.getByRole("button", { name: "Confirm stored" })).toBeDisabled();
});

it("accepts typed Enter for a queued package at capacity and visibly refuses a new one", async () => {
  const user = userEvent.setup();
  let version = 30;
  mocks.query.mockImplementation(
    async (name: string, args: { code?: string }) =>
      querySuccess(
        name.endsWith(":resolvePackageCode")
          ? {
              ok: true,
              unit: {
                ...unit,
                id: `unit-${args.code}`,
                code: String(args.code),
                version,
              },
            }
          : { ok: true, location },
      ),
  );
  show();
  const checklist = within(screen.getByRole("list", { name: "Before review" }));
  for (let index = 1; index <= MAX_SCAN_UNITS; index++) {
    fireEvent.change(screen.getByRole("textbox", { name: "Package code" }), {
      target: { value: `P-${index}` },
    });
    // The lookup resolves within the same act, so no polling is needed.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add package" }));
    });
  }
  expect(
    checklist.getByText(
      `${MAX_SCAN_UNITS} of ${MAX_SCAN_UNITS} packages scanned`,
    ),
  ).toBeInTheDocument();
  const code = screen.getByRole("textbox", { name: "Package code" });
  const firstFill = screen.getAllByRole("spinbutton", {
    name: "Fullness (%)",
  })[0]!;
  fireEvent.change(firstFill, { target: { value: "70" } });
  version = 31;
  await user.type(code, "P-1{Enter}");
  expect(mocks.query).toHaveBeenLastCalledWith(
    expect.stringContaining(":resolvePackageCode"),
    { warehouseId: "warehouse-a", code: "P-1" },
  );
  expect(code).toHaveValue("");
  expect(firstFill).toHaveValue(70);

  await user.type(code, "P-EXTRA{Enter}");
  expect(mocks.query).toHaveBeenLastCalledWith(
    expect.stringContaining(":resolvePackageCode"),
    { warehouseId: "warehouse-a", code: "P-EXTRA" },
  );
  expect(screen.queryByText("P-EXTRA")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent(
    `This group holds up to ${MAX_SCAN_UNITS} packages. Assign it, then scan the next group.`,
  );
  expect(
    screen.getAllByRole("spinbutton", { name: "Fullness (%)" }),
  ).toHaveLength(MAX_SCAN_UNITS);
  await verify();
  fireEvent.click(
    screen.getByRole("button", { name: "Review storage assignment" }),
  );
  await user.click(
    await screen.findByRole("checkbox", { name: /I placed these packages/ }),
  );
  await user.click(screen.getByRole("button", { name: "Confirm stored" }));
  await waitFor(() => expect(mocks.assign).toHaveBeenCalledOnce());
  expect(mocks.assign.mock.calls[0]![0].units[0]).toEqual({
    unitId: "unit-P-1",
    version: 31,
    fillPercent: 70,
  });
}, 30_000);

it("ignores a location verification that resolves after the typed destination changes", async () => {
  show();
  await add();
  let finish!: (
    value: ReturnType<
      typeof querySuccess<{ ok: true; location: typeof location }>
    >,
  ) => void;
  mocks.query.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.change(
    screen.getByRole("textbox", { name: "Storage location code" }),
    { target: { value: "OLD" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Verify location" }));
  fireEvent.change(
    screen.getByRole("textbox", { name: "Storage location code" }),
    { target: { value: "NEW" } },
  );
  await act(async () => finish(querySuccess({ ok: true, location })));
  expect(
    screen.getByRole("textbox", { name: "Storage location code" }),
  ).toHaveValue("NEW");
  expect(
    screen.getByRole("button", { name: "Review storage assignment" }),
  ).toBeDisabled();
});
it("recovers the same scanned-location assignment identity after selective request storage failure and remount", async () => {
  mocks.assign.mockRejectedValueOnce(new Error("NETWORK_ERROR"));
  const view = show();
  await add();
  fireEvent.click(screen.getByRole("button", { name: "Scan location" }));
  await act(async () => mocks.decode!("ZONE-A"));
  fireEvent.click(screen.getByRole("button", { name: "Close scanner" }));
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Close scanner" })).toBeNull(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Review storage assignment" }),
  );
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I placed these packages/ }),
  );
  const setItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (key.startsWith("fg-requests:"))
      throw new Error("Selective quota failure");
    return setItem.call(this, key, value);
  });
  fireEvent.click(screen.getByRole("button", { name: "Confirm stored" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Confirm stored" }),
    ).toBeEnabled(),
  );
  const first = mocks.assign.mock.calls[0]![0];
  expect(first.location.method).toBe("SCAN");
  view.unmount();
  mocks.query.mockClear();
  show();
  await waitFor(() =>
    expect(
      screen.getByRole("dialog", { name: "Confirm package storage" }),
    ).toBeVisible(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm stored" }));
  await waitFor(() => expect(mocks.assign).toHaveBeenCalledTimes(2));
  expect(mocks.assign.mock.calls[1]![0]).toEqual(first);
  expect(mocks.query).not.toHaveBeenCalled();
});

it("ignores a manual package lookup after the assignment page unmounts", async () => {
  const view = show();
  let finish!: (
    value: ReturnType<typeof querySuccess<{ ok: true; unit: typeof unit }>>,
  ) => void;
  mocks.query.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Package code" }), {
    target: { value: "P-A" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add package" }));
  view.unmount();
  await act(async () => finish(querySuccess({ ok: true, unit })));
  show();
  expect(screen.queryByRole("spinbutton", { name: "Fullness (%)" })).toBeNull();
  expect(mocks.assign).not.toHaveBeenCalled();
});
it("Forward restores the selected scanner without losing the package group", async () => {
  show();
  await add();
  fireEvent.click(screen.getByRole("button", { name: "Scan location" }));
  await waitFor(() =>
    expect(screen.getByRole("dialog", { name: "Scan location" })).toBeVisible(),
  );
  act(() => window.history.back());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  act(() => window.history.forward());
  await waitFor(() =>
    expect(screen.getByRole("dialog", { name: "Scan location" })).toBeVisible(),
  );
  expect(
    screen.getByRole("spinbutton", { name: "Fullness (%)", hidden: true }),
  ).toHaveValue(100);
});

it("a pending scanner Close cannot rewrite a new same-path owner after unmount", async () => {
  const view = show();
  fireEvent.click(screen.getByRole("button", { name: "Scan packages" }));
  await waitFor(() => expect(screen.getByRole("dialog")).toBeVisible());
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  fireEvent.click(screen.getByRole("button", { name: "Close scanner" }));
  expect(back).toHaveBeenCalled();
  view.unmount();
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods/packages/scan?batchId=batch-a&fresh=1#new-owner",
  );
  show();
  act(() =>
    window.dispatchEvent(
      new PopStateEvent("popstate", { state: window.history.state }),
    ),
  );
  expect(window.location.search).toBe("?batchId=batch-a&fresh=1");
  expect(window.location.hash).toBe("#new-owner");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("direct unit package scanning rejects a different first package identity", async () => {
  renderWithIntl(
    <NavigationGuardProvider>
      <PackageScanScreen unitId="pallet-a" />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  mocks.query.mockResolvedValueOnce(
    querySuccess({ ok: true, unit: { ...unit, id: "other-unit" } }),
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Package code" }), {
    target: { value: "OTHER" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add package" }));
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This label cannot be assigned",
    ),
  );
  expect(screen.queryByRole("spinbutton", { name: "Fullness (%)" })).toBeNull();
  expect(mocks.assign).not.toHaveBeenCalled();
});
async function addAnotherPackage(code: string, id: string) {
  mocks.query.mockResolvedValueOnce(
    querySuccess({ ok: true, unit: { ...unit, id, code } }),
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Package code" }), {
    target: { value: code },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add package" }));
  await screen.findByText(new RegExp(`[0-9]\\. ${code}`));
}

it("reorders scanned packages without another lookup and requires renewed physical confirmation", async () => {
  show();
  await add();
  await addAnotherPackage("P-B", "pallet-b");
  await addAnotherPackage("P-C", "pallet-c");
  // The scanned queue, not the review checklist.
  const queue = screen
    .getAllByRole("list")
    .find((list) => !list.hasAttribute("aria-labelledby"))!;
  fireEvent.change(
    within(queue).getAllByRole("spinbutton", { name: "Fullness (%)" })[2]!,
    { target: { value: "62" } },
  );
  await verify();
  fireEvent.click(
    screen.getByRole("button", { name: "Review storage assignment" }),
  );
  let dialog = await screen.findByRole("dialog", {
    name: "Confirm package storage",
  });
  fireEvent.click(within(dialog).getByRole("checkbox"));
  fireEvent.click(
    within(dialog).getAllByRole("button", { name: "Back to edit" })[0]!,
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  mocks.query.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Move P-C up" }));
  expect(within(queue).getAllByRole("listitem")[1]).toHaveTextContent("2. P-C");
  expect(
    within(within(queue).getAllByRole("listitem")[1]!).getByRole("spinbutton"),
  ).toHaveValue(62);
  expect(mocks.query).not.toHaveBeenCalled();

  fireEvent.click(
    screen.getByRole("button", { name: "Review storage assignment" }),
  );
  dialog = await screen.findByRole("dialog", {
    name: "Confirm package storage",
  });
  expect(
    within(dialog).getByRole("button", { name: "Confirm stored" }),
  ).toBeDisabled();
  expect(within(dialog).getAllByRole("listitem")[1]).toHaveTextContent(
    "2. P-C · 62%",
  );
  fireEvent.click(within(dialog).getByRole("checkbox"));
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Confirm stored" }),
  );
  await waitFor(() =>
    expect(mocks.assign).toHaveBeenCalledWith(
      expect.objectContaining({
        units: [
          { unitId: "pallet-a", version: 20, fillPercent: 100 },
          { unitId: "pallet-c", version: 20, fillPercent: 62 },
          { unitId: "pallet-b", version: 20, fillPercent: 100 },
        ],
        physicalConfirmed: true,
      }),
    ),
  );
});

it("keeps the direct-entry package first when reordering the rest of the queue", async () => {
  renderWithIntl(
    <NavigationGuardProvider>
      <PackageScanScreen unitId="pallet-a" />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  await add();
  await addAnotherPackage("P-B", "pallet-b");
  await addAnotherPackage("P-C", "pallet-c");
  expect(screen.queryByRole("button", { name: "Move P-A down" })).toBeNull();
  const firstMovable = screen.getByRole("button", { name: "Move P-B up" });
  expect(firstMovable).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(firstMovable);
  expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("1. P-A");
  const moveDown = screen.getByRole("button", { name: "Move P-B down" });
  moveDown.focus();
  fireEvent.click(moveDown);
  expect(moveDown).toHaveFocus();
  expect(screen.getByRole("status")).toHaveTextContent(
    "P-B moved to position 3.",
  );
  expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("1. P-A");
  expect(screen.getAllByRole("listitem")[1]).toHaveTextContent("2. P-C");
  expect(screen.getAllByRole("listitem")[2]).toHaveTextContent("3. P-B");
});

it("direct batch package scan Header Back uses its safe batch parent", async () => {
  show();
  mocks.replace.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(mocks.replace).toHaveBeenCalledWith("/finished-goods/batches/batch-a");
});

it.each([
  ["Scan packages", "Package code"],
  ["Scan location", "Storage location code"],
])(
  "returns from %s to the matching manual field without verifying a code",
  async (scanner, field) => {
    show();
    const input = screen.getByRole("textbox", { name: field });
    fireEvent.change(input, { target: { value: "PRESERVED-CODE" } });
    fireEvent.click(screen.getByRole("button", { name: scanner }));
    await waitFor(() => expect(window.location.search).toContain("overlay"));
    fireEvent.click(screen.getByRole("button", { name: "Type code" }));
    await waitFor(() => expect(input).toHaveFocus());
    await waitFor(() =>
      expect(window.location.search).not.toContain("overlay"),
    );
    expect(input).toHaveValue("PRESERVED-CODE");
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.assign).not.toHaveBeenCalled();
  },
);
