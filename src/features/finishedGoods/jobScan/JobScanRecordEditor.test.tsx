import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  writeFailure,
  writeSuccess,
  querySuccess,
} from "@tests/fixtures/finished-goods-ui";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { JobScanRecordEditor } from "./JobScanRecordEditor";
import { useState } from "react";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { guardedNavigate } from "@/lib/navigationGuard";
import type { RefValue } from "@/lib/convex/clientRef";
import type { fgRefs } from "@/lib/convex/finishedGoodsApi";

const mocks = vi.hoisted(() => ({ save: vi.fn(), close: vi.fn() }));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  Link: () => null,
}));
vi.mock("convex/react", () => ({
  useMutation: () => mocks.save,
  useQuery: () => querySuccess({ complete: true, items: [] }),
}));
const record: RefValue<typeof fgRefs.listJobScans>["items"][number] = {
  partName: undefined,
  customer: undefined,
  deliveryDate: undefined,
  manufacturingDate: undefined,
  quantity: undefined,
  factoryQuantity: undefined,
  customerQuantity: undefined,
  imageUrl: undefined,
  storageFormat: undefined,
  locationCode: undefined,
  locationName: undefined,
  buildingName: undefined,
  floorNumber: undefined,
  id: "scan-a",
  factoryOrder: "FO12345",
  productBarcodeText: "SKU-A",
  locationText: "Dock",
  mapped: false,
  source: "AI",
  createdAt: 1000,
  version: 3,
  updatedAt: 1000,
};
beforeEach(() => {
  window.history.replaceState(
    { __NA: true },
    "",
    "/en/finished-goods/scan/records?status=ALL#rows",
  );
  mocks.save.mockReset().mockResolvedValue(writeSuccess("scan-a"));
  mocks.close.mockReset();
});
function show(locale: "en" | "th" = "en") {
  return renderWithIntl(
    <NavigationGuardProvider>
      <JobScanRecordEditor
        record={record}
        warehouseId="warehouse-a"
        onClose={mocks.close}
      />
    </NavigationGuardProvider>,
    { locale, workspace: false, preserveProviders: true },
  );
}
it("opens on the correction title and keeps the original identity beside quantity-first fields", async () => {
  show();
  const title = screen.getByRole("heading", {
    name: "Correct saved job ticket",
  });
  await waitFor(() => expect(title).toHaveFocus());
  expect(screen.getByText("FO12345", { selector: "span" })).toBeVisible();
  const location = screen.getByText("Recorded location text").closest("dl")!;
  expect(within(location).getByText("Dock")).toBeVisible();
  expect(within(location).getByText("Needs location")).toBeVisible();
  const quantity = screen.getByRole("spinbutton", { name: "Quantity" });
  const optional = screen.getByRole("textbox", { name: "Part name" });
  expect(
    quantity.compareDocumentPosition(optional) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByRole("textbox", { name: /Job No\./ })).toHaveValue(
    "FO12345",
  );
  expect(mocks.save).not.toHaveBeenCalled();
});
it.each(["en", "th"] as const)(
  "keeps the actual mapped location and unchanged description in correction context in %s",
  (locale) => {
    renderWithIntl(
      <NavigationGuardProvider>
        <JobScanRecordEditor
          record={{ ...record, mapped: true, locationCode: "LOC-01" }}
          warehouseId="warehouse-a"
          onClose={mocks.close}
        />
      </NavigationGuardProvider>,
      { locale, workspace: false, preserveProviders: true },
    );
    const location = screen
      .getByText(locale === "en" ? "Location" : "ตำแหน่ง")
      .closest("dl")!;
    expect(within(location).getByText("LOC-01")).toBeVisible();
    expect(
      within(location).getByText(
        locale === "en" ? "Location set" : "ระบุตำแหน่งแล้ว",
      ),
    ).toBeVisible();
    expect(within(location).queryByText("Dock")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
      locale === "en"
        ? "Only ticket details change. Inventory, quantities in stock, and the mapped location are unchanged. Corrections are recorded in history."
        : "แก้ได้เฉพาะรายละเอียดบนใบ Job โดยสินค้าคงคลัง จำนวนในสต็อก และตำแหน่งที่ผูกไว้จะไม่เปลี่ยน ระบบเก็บประวัติการแก้ไขไว้",
    );
    expect(mocks.save).not.toHaveBeenCalled();
  },
);
it.each([
  {
    locale: "en" as const,
    save: "Save correction",
    noChanges: "No changes yet.",
    job: "Job No.",
    product: "Product barcode",
    quantity: "Quantity",
    requiredJob: "Enter or scan Job No.",
    requiredProduct: "Enter or scan Product barcode",
    invalid: "Enter a valid quantity of zero or more.",
  },
  {
    locale: "th" as const,
    save: "บันทึกการแก้ไข",
    noChanges: "ยังไม่มีการแก้ไข",
    job: "เลขที่ Job",
    product: "บาร์โค้ดสินค้า",
    quantity: "จำนวน",
    requiredJob: "กรอกหรือสแกนเลขที่ Job",
    requiredProduct: "กรอกหรือสแกนบาร์โค้ดสินค้า",
    invalid: "กรุณาระบุจำนวนเป็นตัวเลขตั้งแต่ศูนย์ขึ้นไป",
  },
])(
  "describes the actual correction blocker in $locale and clears it for a valid dirty draft",
  (labels) => {
    show(labels.locale);
    const save = screen.getByRole("button", { name: labels.save });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(labels.noChanges);
    const descriptionId = save.getAttribute("aria-describedby")!;
    expect(document.querySelectorAll(`[id="${descriptionId}"]`)).toHaveLength(
      1,
    );
    const job = screen.getByRole("textbox", { name: labels.job });
    const product = screen.getByRole("textbox", { name: labels.product });
    fireEvent.change(job, { target: { value: "" } });
    fireEvent.change(product, { target: { value: "" } });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(labels.requiredJob);
    fireEvent.change(job, { target: { value: "FO12345" } });
    expect(save).toHaveAccessibleDescription(labels.requiredProduct);
    fireEvent.change(product, { target: { value: "SKU-A" } });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(labels.noChanges);
    const quantity = screen.getByRole("spinbutton", {
      name: labels.quantity,
    });
    fireEvent.change(quantity, { target: { value: "-1" } });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(labels.invalid);
    fireEvent.change(quantity, { target: { value: "0.5" } });
    expect(save).toBeEnabled();
    expect(save).not.toHaveAttribute("aria-describedby");
    fireEvent.change(quantity, { target: { value: "" } });
    // The existing dirty predicate distinguishes an edited empty value from
    // an absent baseline value; presentation must not normalize that state.
    expect(save).toBeEnabled();
    expect(save).not.toHaveAttribute("aria-describedby");
    expect(mocks.save).not.toHaveBeenCalled();
  },
);
it("explains printed date entry and saves the Buddhist year without conversion", async () => {
  show();
  const delivery = screen.getByRole("textbox", { name: "Delivery date" });
  const manufacturing = screen.getByRole("textbox", {
    name: "MFG date",
  });
  expect(delivery).toHaveAccessibleDescription(
    "Copy the date and year exactly as printed, e.g. 6/7/2569.",
  );
  expect(manufacturing).toHaveAccessibleDescription(
    "Copy the date and year exactly as printed, e.g. 6/7/2569.",
  );
  fireEvent.change(delivery, { target: { value: "6/7/2569" } });
  fireEvent.change(manufacturing, { target: { value: "27/7/2569" } });
  fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0].fields).toMatchObject({
    deliveryDate: "6/7/2569",
    manufacturingDate: "27/7/2569",
  });
});
it("saves only ticket fields with the reviewed version and preserves correction after conflict", async () => {
  mocks.save.mockResolvedValueOnce(writeFailure("STALE_REVISION"));
  show();
  fireEvent.change(screen.getByRole("textbox", { name: "Job No." }), {
    target: { value: "FO99999" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Save correction" }),
    ).toBeEnabled(),
  );
  expect(screen.getByRole("textbox", { name: "Job No." })).toHaveValue(
    "FO99999",
  );
  expect(mocks.close).not.toHaveBeenCalled();
  const first = mocks.save.mock.calls[0]![0];
  expect(first).toMatchObject({
    jobScanId: "scan-a",
    expectedVersion: 3,
    warehouseId: "warehouse-a",
    fields: { factoryOrder: "FO99999", productBarcodeText: "SKU-A" },
  });
  expect(first.fields).not.toHaveProperty("locationId");
  expect(first.fields).not.toHaveProperty("source");
  fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
  await waitFor(() => expect(mocks.close).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[1]![0]).toEqual(first);
});
it("retains a stale correction draft until the user explicitly loads the current ticket", async () => {
  const view = show();
  fireEvent.change(screen.getByRole("textbox", { name: "Job No." }), {
    target: { value: "FO99999" },
  });
  view.rerender(
    <NavigationGuardProvider>
      <JobScanRecordEditor
        record={{ ...record, version: 4, productBarcodeText: "SERVER-SKU" }}
        warehouseId="warehouse-a"
        onClose={mocks.close}
      />
    </NavigationGuardProvider>,
  );
  expect(
    screen.getByRole("button", { name: "Save correction" }),
  ).toBeDisabled();
  expect(screen.getByRole("textbox", { name: "Job No." })).toHaveValue(
    "FO99999",
  );
  fireEvent.click(screen.getByRole("button", { name: "Load current ticket" }));
  expect(screen.getByRole("textbox", { name: "Product barcode" })).toHaveValue(
    "SERVER-SKU",
  );
  expect(mocks.save).not.toHaveBeenCalled();
});
it("guards dirty ticket Cancel and keeps the correction when dismissal is canceled", async () => {
  show();
  fireEvent.change(screen.getByRole("textbox", { name: "Job No." }), {
    target: { value: "FO99999" },
  });
  fireEvent.click(screen.getAllByRole("button", { name: "Cancel" }).at(-1)!);
  await waitFor(() =>
    expect(
      screen.getByRole("dialog", { name: "Discard changes?" }),
    ).toBeVisible(),
  );
  expect(
    screen.getByRole("dialog", { name: "Discard changes?" }),
  ).toHaveAccessibleDescription(
    "Your edits to Job FO12345 will be lost. The saved record stays as it was.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.getByRole("textbox", { name: "Job No." })).toHaveValue(
    "FO99999",
  );
  expect(mocks.close).not.toHaveBeenCalled();
});

function OwnedCorrection() {
  const [open, setOpen] = useState(true);
  return (
    <NavigationGuardProvider>
      {open ? (
        <JobScanRecordEditor
          record={record}
          warehouseId="warehouse-a"
          onClose={() => {
            mocks.close();
            setOpen(false);
          }}
        />
      ) : (
        <p>Correction closed</p>
      )}
    </NavigationGuardProvider>
  );
}
it.each(["Cancel", "Save correction"])(
  "ticket %s consumes its editor before the next native Back",
  async (action) => {
    window.history.replaceState(
      { appNavigationIndex: 0 },
      "",
      "/en/finished-goods/scan?source=kept#scan",
    );
    const stop = trackAppHistory();
    window.history.pushState(
      {},
      "",
      "/en/finished-goods/scan/records?status=ALL#rows",
    );
    const view = renderWithIntl(<OwnedCorrection />, {
      locale: "en",
      workspace: false,
    });
    try {
      if (action === "Save correction") {
        fireEvent.change(screen.getByRole("textbox", { name: "Job No." }), {
          target: { value: "FO99999" },
        });
      }
      fireEvent.click(screen.getAllByRole("button", { name: action }).at(-1)!);
      await screen.findByText("Correction closed");
      await waitFor(() =>
        expect(window.location.search + window.location.hash).toBe(
          "?status=ALL#rows",
        ),
      );
      act(() => window.history.back());
      await waitFor(() =>
        expect(window.location.pathname).toBe("/en/finished-goods/scan"),
      );
      expect(window.location.search + window.location.hash).toBe(
        "?source=kept#scan",
      );
      expect(mocks.close).toHaveBeenCalledOnce();
    } finally {
      view.unmount();
      stop();
    }
  },
);

it("retries an accepted ticket correction after losing the response and observing the advanced revision", async () => {
  mocks.save.mockRejectedValueOnce(
    new Error("Response lost after server committed"),
  );
  const view = show();
  fireEvent.change(screen.getByRole("textbox", { name: "Job No." }), {
    target: { value: "FO99999" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
  await screen.findByRole("button", { name: "Retry correction" });
  const original = mocks.save.mock.calls[0]![0];
  view.rerender(
    <NavigationGuardProvider>
      <JobScanRecordEditor
        record={{
          ...record,
          factoryOrder: "FO99999",
          version: 4,
          updatedAt: 1001,
        }}
        warehouseId="warehouse-a"
        onClose={mocks.close}
      />
    </NavigationGuardProvider>,
  );
  expect(screen.getByRole("textbox", { name: "Job No." })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Retry correction" }),
  ).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Retry correction" }),
  ).not.toHaveAttribute("aria-describedby");
  fireEvent.click(screen.getByRole("button", { name: "Retry correction" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  expect(mocks.save.mock.calls[1]![0]).toEqual(original);
  expect(original.expectedVersion).toBe(3);
  await waitFor(() => expect(mocks.close).toHaveBeenCalledOnce());
});
it("keeps normal new correction writes blocked on a newer revision after a known rejection", async () => {
  mocks.save.mockResolvedValueOnce(writeFailure("STALE_REVISION"));
  const view = show();
  fireEvent.change(screen.getByRole("textbox", { name: "Job No." }), {
    target: { value: "FO99999" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Save correction" }),
    ).toBeEnabled(),
  );
  view.rerender(
    <NavigationGuardProvider>
      <JobScanRecordEditor
        record={{ ...record, version: 4, updatedAt: 1001 }}
        warehouseId="warehouse-a"
        onClose={mocks.close}
      />
    </NavigationGuardProvider>,
  );
  expect(
    screen.getByRole("button", { name: "Save correction" }),
  ).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Retry correction" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Save correction" }),
  ).toHaveAccessibleDescription(
    "This ticket changed. Your draft is retained; load the current ticket before saving.",
  );
  expect(mocks.save).toHaveBeenCalledOnce();
});

it("describes only the unsaved Thai correction before keeping or discarding it", async () => {
  show("th");
  fireEvent.change(screen.getByRole("textbox", { name: "เลขที่ Job" }), {
    target: { value: "FO99999" },
  });
  fireEvent.click(screen.getAllByRole("button", { name: "ยกเลิก" }).at(-1)!);
  const guard = await screen.findByRole("dialog", {
    name: "ละทิ้งการเปลี่ยนแปลง?",
  });
  expect(guard).toHaveAccessibleDescription(
    "การแก้ไขใบ Job FO12345 จะหายไป ข้อมูลที่บันทึกไว้จะไม่เปลี่ยน",
  );
  fireEvent.click(screen.getByRole("button", { name: "แก้ไขต่อ" }));
  expect(screen.getByRole("textbox", { name: "เลขที่ Job" })).toHaveValue(
    "FO99999",
  );
  fireEvent.click(screen.getAllByRole("button", { name: "ยกเลิก" }).at(-1)!);
  fireEvent.click(screen.getByRole("button", { name: "ละทิ้งการเปลี่ยนแปลง" }));
  await waitFor(() => expect(mocks.close).toHaveBeenCalledOnce());
  expect(mocks.save).not.toHaveBeenCalled();
});

it("keeps the contextual correction protected during a pending write and retains edits after refusal", async () => {
  let finish!: (result: ReturnType<typeof writeFailure>) => void;
  mocks.save.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  show();
  fireEvent.change(screen.getByRole("textbox", { name: "Job No." }), {
    target: { value: "FO99999" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(screen.getByRole("textbox", { name: "Job No." })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Saving…" }),
  ).toHaveAccessibleDescription("Saving…");
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  const leave = vi.fn();
  act(() => guardedNavigate(leave));
  expect(screen.getByTestId("navigation-guard-pending")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Discard changes" }),
  ).toBeDisabled();
  expect(leave).not.toHaveBeenCalled();
  await act(async () => finish(writeFailure("DENIED")));
  await waitFor(() =>
    expect(
      screen.queryByTestId("navigation-guard-pending"),
    ).not.toBeInTheDocument(),
  );
  expect(
    screen.getByRole("dialog", { name: "Discard changes?" }),
  ).toHaveAccessibleDescription(
    "Your edits to Job FO12345 will be lost. The saved record stays as it was.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.getByRole("textbox", { name: "Job No." })).toHaveValue(
    "FO99999",
  );
  expect(mocks.close).not.toHaveBeenCalled();
  expect(leave).not.toHaveBeenCalled();
});

it.each([
  { entered: "", expected: undefined },
  { entered: "0", expected: 0 },
  { entered: "0.1", expected: 0.1 },
  { entered: "1.1", expected: 1.1 },
])(
  "preserves optional quantity '$entered' in the exact correction payload",
  async ({ entered, expected }) => {
    show();
    const quantity = screen.getByRole("spinbutton", { name: "Quantity" });
    expect(quantity).toHaveValue(null);
    fireEvent.change(screen.getByRole("textbox", { name: "Job No." }), {
      target: { value: "FO99999" },
    });
    fireEvent.change(quantity, { target: { value: entered } });
    expect(quantity).toHaveValue(expected ?? null);
    fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0]![0].fields.quantity).toBe(expected);
    expect(mocks.save.mock.calls[0]![0].fields.factoryQuantity).toBeUndefined();
  },
);

it("retains quantity validation after clearing a decimal and rejects scientific notation", async () => {
  show();
  const quantity = screen.getByRole("spinbutton", { name: "Quantity" });
  fireEvent.change(quantity, { target: { value: "1.1" } });
  expect(quantity).toHaveValue(1.1);
  fireEvent.change(quantity, { target: { value: "" } });
  expect(quantity).toHaveValue(null);
  fireEvent.change(quantity, { target: { value: "1e2" } });
  expect(
    screen.getByRole("button", { name: "Save correction" }),
  ).toBeDisabled();
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.change(quantity, { target: { value: "0.5" } });
  fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![0].fields.quantity).toBe(0.5);
});
