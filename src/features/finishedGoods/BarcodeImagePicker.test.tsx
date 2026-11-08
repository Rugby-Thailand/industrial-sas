import type * as BarcodeImageModule from "./barcodeImage";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { BarcodeCameraBox } from "./BarcodeCameraBox";
import { BarcodeImagePicker } from "./BarcodeImagePicker";
import { TicketFieldScanner } from "./jobScan/TicketFieldScanner";
import type { BarcodeImageResult } from "./barcodeImage";

const mocks = vi.hoisted(() => ({ read: vi.fn(), stop: vi.fn() }));
vi.mock("./barcodeImage", async (importOriginal) => ({
  ...(await importOriginal<typeof BarcodeImageModule>()),
  readBarcodeImage: mocks.read,
}));
vi.mock("./useBarcodeCamera", () => ({
  useBarcodeCamera: () => ({
    videoRef: { current: null },
    state: "ERROR",
    error: "PERMISSION",
    torchAvailable: false,
    torchOn: false,
    toggleTorch: vi.fn(),
    start: vi.fn(),
    stop: mocks.stop,
  }),
}));
const result = (
  codes = ["DEMO-PRODUCT"],
  reviewRequired = false,
): BarcodeImageResult => ({ codes, reviewRequired, attempts: 1, elapsedMs: 1 });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue(result());
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:label");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
function choose(type = "image/jpeg") {
  fireEvent.change(screen.getByLabelText("Choose image"), {
    target: { files: [new File(["pixels"], "label.jpg", { type })] },
  });
}
it.each([false, true])(
  "keeps explicit image acceptance and the same AI crop when grouped review is %s",
  async (grouped) => {
    const onCode = vi.fn(),
      onReadWithAi = vi.fn();
    renderWithIntl(
      <BarcodeCameraBox
        mode="LOCATION"
        onCode={onCode}
        onReadWithAi={onReadWithAi}
        {...(grouped ? { reviewPresentation: "grouped" as const } : {})}
      />,
      { locale: "en" },
    );
    choose();
    const accept = await screen.findByRole("button", {
      name: "Use location code",
    });
    expect(accept).toBeEnabled();
    expect(onCode).not.toHaveBeenCalled();
    expect(onReadWithAi).not.toHaveBeenCalled();
    expect(screen.queryByText("Location verified")).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Image and scan options" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Crop barcode" }));
    const ai = screen.getByRole("button", { name: "Read this image with AI" });
    const chooseAgain = screen.getByRole("button", { name: "Choose image" });
    expect(
      Boolean(
        ai.compareDocumentPosition(chooseAgain) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(grouped);
    const selected = mocks.read.mock.calls[0]![0];
    fireEvent.click(ai);
    expect(onReadWithAi).toHaveBeenCalledExactlyOnceWith(selected, {
      x: 0.1,
      y: 0.25,
      width: 0.8,
      height: 0.5,
    });
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(onCode).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:label");
  },
);
it("keeps image acquisition usable after camera denial and switches sources without cancelling the owner", async () => {
  const onCode = vi.fn(),
    onClose = vi.fn();
  renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" onCode={onCode} onClose={onClose} />,
    { locale: "en" },
  );
  expect(screen.getByRole("button", { name: "Choose image" })).toBeEnabled();
  choose();
  await screen.findByRole("button", { name: /^Use [12] codes?$/ });
  expect(mocks.stop).toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(onCode).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /^Use [12] codes?$/ }));
  expect(onCode).toHaveBeenCalledWith("DEMO-PRODUCT");
});
it("keeps Thai permission recovery tied to retry and image alternatives", () => {
  const onCode = vi.fn();
  renderWithIntl(<BarcodeCameraBox mode="LOCATION" onCode={onCode} />, {
    locale: "th",
  });
  expect(
    screen.getByText(
      "อนุญาตให้ใช้กล้องในการตั้งค่าเบราว์เซอร์ แล้วลองอีกครั้ง หากไม่ใช้กล้อง เลือกภาพหรือกรอกรหัสได้",
    ),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "ลองเปิดกล้องอีกครั้ง" }),
  ).toBeEnabled();
  expect(screen.getByRole("button", { name: "เลือกภาพ" })).toBeEnabled();
  expect(mocks.read).not.toHaveBeenCalled();
  expect(onCode).not.toHaveBeenCalled();
});

it("requires explicit label review before delivering a curved result", async () => {
  mocks.read.mockResolvedValue(result(["DEMO-PRODUCT"], true));
  const onCode = vi.fn();
  renderWithIntl(<BarcodeCameraBox mode="PACKAGES" onCode={onCode} />, {
    locale: "en",
  });
  choose();
  await screen.findByText("Check the label before using this code");
  expect(onCode).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Checked — use this code" }),
  );
  expect(onCode).toHaveBeenCalledOnce();
});
it("delivers a JOB/product pair together only after image acceptance", async () => {
  mocks.read.mockResolvedValue(result(["FO12345678", "DEMO-PRODUCT"]));
  const batch = vi.fn(),
    single = vi.fn();
  renderWithIntl(
    <BarcodeCameraBox
      mode="PACKAGES"
      imageTarget="TICKET"
      onCode={single}
      onImageCodes={batch}
    />,
    { locale: "en" },
  );
  choose();
  await screen.findByRole("button", { name: /^Use [12] codes?$/ });
  fireEvent.click(screen.getByRole("button", { name: /^Use [12] codes?$/ }));
  expect(batch).toHaveBeenCalledWith(["FO12345678", "DEMO-PRODUCT"]);
  expect(single).not.toHaveBeenCalled();
});
it("requires a choice for several distinct location codes", async () => {
  mocks.read.mockResolvedValue(result(["ZONE-A", "ZONE-B"]));
  const onCode = vi.fn();
  renderWithIntl(<BarcodeCameraBox mode="LOCATION" onCode={onCode} />, {
    locale: "en",
  });
  choose();
  await screen.findByText("Several codes found. Choose the one you want.");
  expect(onCode).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "ZONE-B" }));
  expect(onCode).toHaveBeenCalledWith("ZONE-B");
});
it("cancels pending reads and ignores a decoder that resolves after cancellation", async () => {
  let finish!: (value: BarcodeImageResult) => void;
  mocks.read.mockImplementation(
    () => new Promise((resolve) => (finish = resolve)),
  );
  const onCode = vi.fn();
  renderWithIntl(<BarcodeCameraBox mode="PACKAGES" onCode={onCode} />, {
    locale: "en",
  });
  choose();
  const signal = mocks.read.mock.calls[0]![2] as AbortSignal;
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(signal.aborted).toBe(true);
  await act(async () => finish(result()));
  expect(onCode).not.toHaveBeenCalled();
  expect(screen.queryByText("DEMO-PRODUCT")).not.toBeInTheDocument();
});
it("switching back to camera aborts an image without invoking scanner close", async () => {
  mocks.read.mockReturnValue(new Promise(() => {}));
  const onClose = vi.fn();
  renderWithIntl(
    <BarcodeCameraBox
      mode="PACKAGES"
      startOnMount={false}
      onCode={vi.fn()}
      onClose={onClose}
    />,
    { locale: "en" },
  );
  choose();
  const signal = mocks.read.mock.calls[0]![2] as AbortSignal;
  fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
  expect(signal.aborted).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
});
it("unmount aborts pending work and releases preview URLs", () => {
  mocks.read.mockReturnValue(new Promise(() => {}));
  const onCode = vi.fn();
  const view = renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" onCode={onCode} />,
    { locale: "en" },
  );
  choose();
  const signal = mocks.read.mock.calls[0]![2] as AbortSignal;
  view.unmount();
  expect(signal.aborted).toBe(true);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:label");
});
it("manual crop retries the selected file and still requires acceptance", async () => {
  const onCode = vi.fn();
  renderWithIntl(<BarcodeCameraBox mode="LOCATION" onCode={onCode} />, {
    locale: "en",
  });
  choose();
  await screen.findByRole("button", { name: "Use location code" });
  fireEvent.click(
    screen.getByRole("button", { name: "Image and scan options" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Crop barcode" }));
  expect(
    screen.queryByRole("button", { name: "Use location code" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText(
      "Adjust the crop to include the barcode and the white margins at both ends.",
      { selector: "p" },
    ),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Read selected area" }));
  await screen.findByRole("button", { name: "Use location code" });
  expect(mocks.read.mock.calls[1]![3]).toEqual({
    x: 0.1,
    y: 0.25,
    width: 0.8,
    height: 0.5,
  });
  expect(onCode).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Use location code" }));
  expect(onCode).toHaveBeenCalledOnce();
  expect(
    screen.queryByText(
      "Adjust the crop to include the barcode and the white margins at both ends.",
    ),
  ).not.toBeInTheDocument();
});

it("successful image review keeps confirmation visible and preserves file and focus through repair disclosure", async () => {
  const onCode = vi.fn();
  renderWithIntl(<BarcodeCameraBox mode="LOCATION" onCode={onCode} />, {
    locale: "en",
  });
  screen.getByRole("button", { name: "Choose image" }).focus();
  choose();
  const review = await screen.findByRole("region", { name: "Barcode read" });
  await waitFor(() => expect(review).toHaveFocus());
  expect(
    screen.queryByRole("button", { name: "Read selected area" }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Image and scan options" }),
  );
  const crop = screen.getByRole("button", { name: "Crop barcode" });
  crop.focus();
  fireEvent.click(crop);
  expect(crop).toHaveFocus();
  expect(crop).toHaveAccessibleName("Cancel crop");
  expect(crop).toHaveAttribute("aria-expanded", "true");
  fireEvent.keyDown(screen.getByRole("button", { name: /Move crop/ }), {
    key: "ArrowRight",
  });
  fireEvent.keyDown(screen.getByRole("button", { name: /Resize crop/ }), {
    key: "ArrowDown",
  });
  fireEvent.click(screen.getByRole("button", { name: "Read selected area" }));
  await screen.findByRole("button", { name: "Use location code" });
  expect(mocks.read.mock.calls[1]![0]).toBe(mocks.read.mock.calls[0]![0]);
  expect(mocks.read.mock.calls[1]![3]).toEqual({
    x: 0.11,
    y: 0.25,
    width: 0.8,
    height: 0.51,
  });
  expect(onCode).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Use location code" }));
  expect(onCode).toHaveBeenCalledWith("DEMO-PRODUCT");
});

it("only transfers a selected image to AI after the explicit AI action", async () => {
  const handoff = vi.fn();
  renderWithIntl(
    <BarcodeCameraBox
      mode="LOCATION"
      onCode={vi.fn()}
      onReadWithAi={handoff}
    />,
    { locale: "en" },
  );
  choose();
  await screen.findByRole("button", { name: "Use location code" });
  expect(handoff).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Image and scan options" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Read this image with AI" }),
  );
  expect(handoff).toHaveBeenCalledWith(expect.any(File), undefined);
  expect(URL.revokeObjectURL).toHaveBeenCalled();
});

it("reports unsupported files without starting the decoder", () => {
  renderWithIntl(<BarcodeCameraBox mode="PACKAGES" onCode={vi.fn()} />, {
    locale: "en",
  });
  choose("text/plain");
  expect(screen.getByText("Choose a JPEG, PNG or WebP image")).toBeVisible();
  expect(mocks.read).not.toHaveBeenCalled();
});
it("selecting the same file again starts a new read", async () => {
  renderWithIntl(<BarcodeCameraBox mode="PACKAGES" onCode={vi.fn()} />, {
    locale: "en",
  });
  choose();
  await screen.findByRole("button", { name: /^Use [12] codes?$/ });
  fireEvent.click(screen.getByRole("button", { name: "Read another image" }));
  choose();
  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
});
it("a JOB-only image cannot populate a product field", async () => {
  mocks.read.mockResolvedValue(result(["FO12345678"]));
  const apply = vi.fn();
  renderWithIntl(
    <TicketFieldScanner
      field="productBarcodeText"
      index={0}
      value=""
      onApply={apply}
      onClose={vi.fn()}
    />,
    { locale: "en" },
  );
  choose();
  await screen.findByRole("button", { name: /^Use [12] codes?$/ });
  fireEvent.click(screen.getByRole("button", { name: /^Use [12] codes?$/ }));
  expect(apply).not.toHaveBeenCalled();
  expect(
    screen.getByText(
      "This barcode belongs to a different field. Scan the label for this field.",
    ),
  ).toBeVisible();
});
it("image scans retain explicit field replacement confirmation", async () => {
  const apply = vi.fn();
  renderWithIntl(
    <TicketFieldScanner
      field="productBarcodeText"
      index={0}
      value="OLD-CODE"
      onApply={apply}
      onClose={vi.fn()}
    />,
    { locale: "en" },
  );
  choose();
  await screen.findByRole("button", { name: /^Use [12] codes?$/ });
  fireEvent.click(screen.getByRole("button", { name: /^Use [12] codes?$/ }));
  expect(apply).not.toHaveBeenCalled();
  expect(screen.getByText("OLD-CODE")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Replace value" }));
  expect(apply).toHaveBeenCalledWith("DEMO-PRODUCT");
});

it("disabling acquisition aborts pending work and prevents a late result", async () => {
  let finish!: (value: BarcodeImageResult) => void;
  mocks.read.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const onCode = vi.fn();
  const view = renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" onCode={onCode} />,
    { locale: "en", preserveProviders: true },
  );
  choose();
  const signal = mocks.read.mock.calls[0]![2] as AbortSignal;
  view.rerender(<BarcodeCameraBox mode="PACKAGES" onCode={onCode} disabled />);
  expect(signal.aborted).toBe(true);
  await act(async () => finish(result()));
  expect(onCode).not.toHaveBeenCalled();
  expect(screen.queryByText("DEMO-PRODUCT")).not.toBeInTheDocument();
});

it("reviews the full label as an image without navigating to file contents", async () => {
  const onCode = vi.fn();
  renderWithIntl(<BarcodeCameraBox mode="PACKAGES" onCode={onCode} />, {
    locale: "en",
  });
  choose();
  await screen.findByRole("button", { name: /^Use [12] codes?$/ });
  fireEvent.click(
    screen.getByRole("button", { name: "View full label image" }),
  );
  expect(
    screen.getByRole("dialog", { name: "View full label image" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("link", { name: "View full label image" }),
  ).not.toBeInTheDocument();
  expect(onCode).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /^Use [12] codes?$/ }),
  ).toBeVisible();
});

it("compact file help preserves acquisition and explicit acceptance without adding history", async () => {
  const onCode = vi.fn();
  const onClose = vi.fn();
  const href = window.location.href;
  const length = window.history.length;
  renderWithIntl(
    <BarcodeCameraBox
      mode="PACKAGES"
      compactHelp
      startOnMount={false}
      onCode={onCode}
      onClose={onClose}
    />,
    { locale: "en" },
  );
  const formats = screen.getByText("JPEG, PNG or WebP, up to 25 MB.");
  expect(formats).not.toBeVisible();
  fireEvent.click(screen.getByText("On-device read · no AI or upload"));
  expect(formats).toBeVisible();
  expect(window.location.href).toBe(href);
  expect(window.history.length).toBe(length);
  expect(mocks.stop).not.toHaveBeenCalled();
  choose();
  await screen.findByRole("button", { name: /^Use [12] codes?$/ });
  expect(onCode).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /^Use [12] codes?$/ }));
  expect(onCode).toHaveBeenCalledExactlyOnceWith("DEMO-PRODUCT");
});

it.each(["en", "th"] as const)(
  "inline ticket image help retains its full guidance and owner across source changes in %s",
  async (locale) => {
    const onCode = vi.fn(),
      onSelect = vi.fn();
    const help = locale === "en" ? "Image info" : "ข้อมูลภาพ";
    const chooseName = locale === "en" ? "Choose image" : "เลือกภาพ";
    const privacy =
      locale === "en"
        ? "On-device read · no AI or upload"
        : "อ่านบนเครื่อง ไม่ใช้ AI หรืออัปโหลด";
    const href = window.location.href,
      length = window.history.length;
    const renderPicker = (source: boolean) => (
      <BarcodeImagePicker
        target="TICKET"
        disabled={false}
        compactHelp
        inlineHelp
        onCodes={onCode}
        onSelect={onSelect}
        sourceControl={
          source ? <button type="button">Camera source</button> : undefined
        }
      />
    );
    const view = renderWithIntl(renderPicker(true), {
      locale,
      preserveProviders: true,
    });
    const summary = screen.getByText(help);
    const details = summary.closest("details")!;
    const picker = screen.getByLabelText(chooseName, { selector: "input" });
    expect(details.open).toBe(false);
    expect(screen.getByText(privacy)).not.toBeVisible();
    fireEvent.click(summary);
    expect(details.open).toBe(true);
    expect(screen.getByText(privacy)).toBeVisible();
    expect(details).toHaveTextContent(/JPEG.*PNG.*WebP.*25 MB/);
    view.rerender(renderPicker(false));
    expect(screen.getByText(help).closest("details")).toBe(details);
    expect(details.open).toBe(true);
    expect(screen.getByLabelText(chooseName, { selector: "input" })).toBe(
      picker,
    );
    expect(
      screen.queryByRole("button", { name: "Camera source" }),
    ).not.toBeInTheDocument();
    view.rerender(renderPicker(true));
    expect(details.open).toBe(true);
    expect(screen.getAllByText(help)).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: chooseName })).toHaveLength(1);
    expect(window.location.href).toBe(href);
    expect(window.history.length).toBe(length);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onCode).not.toHaveBeenCalled();
    const file = new File(["pixels"], "ticket.jpg", { type: "image/jpeg" });
    fireEvent.change(picker, { target: { files: [file] } });
    await waitFor(() => expect(mocks.read).toHaveBeenCalledOnce());
    expect(mocks.read.mock.calls[0]![0]).toBe(file);
    expect(onCode).not.toHaveBeenCalled();
  },
);
